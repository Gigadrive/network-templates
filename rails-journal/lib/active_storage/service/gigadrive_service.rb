require "net/http"
require "json"
require "digest"
require "active_storage/service"

module ActiveStorage
  # Stores Active Storage files in a Gigadrive Network File Storage bucket
  # through its REST API, authenticated as the Function itself.
  #
  # Every deployed Function gets its own OAuth client (GIGADRIVE_CLIENT_ID and
  # GIGADRIVE_CLIENT_SECRET) that may read, write and delete the objects in its
  # environment's buckets, so the app needs no key of its own. Uploads are
  # upload sessions finished with one tus PATCH; reads are signed access URLs.
  #
  #   gigadrive:
  #     service: Gigadrive
  #     bucket: attachments
  class Service::GigadriveService < Service
    class RequestError < StandardError; end

    DEFAULT_API = "https://api.gigadrive.network".freeze

    def initialize(bucket:, **)
      @bucket = bucket
      @public = false
      @token_lock = Mutex.new
      @object_ids = Concurrent::Map.new
      @signed_urls = Concurrent::Map.new
    end

    def upload(key, io, checksum: nil, content_type: nil, **)
      instrument :upload, key: key, checksum: checksum do
        io.rewind if io.respond_to?(:rewind)
        data = io.read.to_s.b
        io.rewind if io.respond_to?(:rewind)

        session = api(:post, "#{bucket_path}/uploads", body: {
          key: key,
          contentLength: data.bytesize,
          checksumSha256: Digest::SHA256.hexdigest(data),
          contentType: content_type
        }.compact)

        # An empty file is stored by the create call itself and has no upload.
        if (upload = session["upload"])
          uri = URI(upload["url"])
          request = Net::HTTP::Patch.new(uri)
          upload["headers"].each { |name, value| request[name] = value }
          request["Tus-Resumable"] = "1.0.0"
          request["Upload-Offset"] = "0"
          request["Content-Type"] = "application/offset+octet-stream"
          request.body = data
          # The last PATCH answers once the object exists and its SHA-256 matched.
          response = http(uri) { |connection| connection.request(request) }
          raise RequestError, "Uploading #{key} failed (#{response.code}): #{response.body.to_s[0, 300]}" unless response.is_a?(Net::HTTPSuccess)
        end
      end
    end

    def download(key, &block)
      instrument :download, key: key do
        uri = URI(signed_url(key, 60))
        if block
          http(uri) do |connection|
            connection.request(Net::HTTP::Get.new(uri)) do |response|
              raise_unless_ok(response, key)
              response.read_body(&block)
            end
          end
        else
          response = http(uri) { |connection| connection.request(Net::HTTP::Get.new(uri)) }
          raise_unless_ok(response, key)
          response.body.to_s.b
        end
      end
    end

    def download_chunk(key, range)
      instrument :download_chunk, key: key, range: range do
        uri = URI(signed_url(key, 60))
        request = Net::HTTP::Get.new(uri)
        request["Range"] = "bytes=#{range.begin}-#{range.exclude_end? ? range.end - 1 : range.end}"
        response = http(uri) { |connection| connection.request(request) }
        raise_unless_ok(response, key)
        response.body.to_s.b
      end
    end

    # Deleting moves the object to the bucket's trash, which File Storage
    # empties after 30 days.
    def delete(key)
      instrument :delete, key: key do
        if (id = object_id_for(key))
          api(:delete, "#{bucket_path}/objects/#{id}", allow_not_found: true)
        end
        @object_ids.delete(key)
        @signed_urls.delete(key)
      end
    end

    def delete_prefixed(prefix)
      instrument :delete_prefixed, prefix: prefix do
        each_object(prefix) do |object|
          api(:delete, "#{bucket_path}/objects/#{object["id"]}", allow_not_found: true)
          @object_ids.delete(object["key"])
          @signed_urls.delete(object["key"])
        end
      end
    end

    def exist?(key)
      instrument :exist, key: key do |payload|
        payload[:exist] = object_id_for(key).present?
      end
    end

    def url_for_direct_upload(*)
      raise NotImplementedError, "Direct uploads are not supported: File Storage takes uploads over tus, not PUT"
    end

    private
      # File Storage cannot set a download name or disposition on a signed URL,
      # so `filename:` and `disposition:` are ignored. The app ends each key in
      # a version of the file name instead.
      def private_url(key, expires_in:, **)
        signed_url(key, expires_in)
      end

      # A page of thumbnails asks for many URLs at once, and each would cost a
      # lookup and a signing call. A signed URL is reused while at least a
      # minute of its life is left, so a five-minute URL serves for four.
      def signed_url(key, expires_in)
        seconds = expires_in.to_i.clamp(60, 86_400)
        cached = @signed_urls[key]
        return cached[:url] if cached && cached[:expires_at] - Time.now >= [ 60, seconds / 2 ].min

        id = object_id_for(key) or raise ActiveStorage::FileNotFoundError, key
        url = api(:get, "#{bucket_path}/objects/#{id}/access-url", query: { expiresInSeconds: seconds }).fetch("url")
        forget_expired_urls if @signed_urls.size > 1_000
        @signed_urls[key] = { url: url, expires_at: Time.now + seconds }
        url
      end

      def forget_expired_urls
        now = Time.now
        @signed_urls.each_pair { |key, entry| @signed_urls.delete(key) if entry[:expires_at] <= now }
      end

      # The API addresses objects by ID; a key is found by listing its prefix.
      # Active Storage never reuses a key, so the answer can be remembered.
      def object_id_for(key)
        @object_ids[key] ||= begin
          found = nil
          each_object(key) { |object| found = object["id"] if object["key"] == key }
          found
        end
      end

      def each_object(prefix)
        cursor = nil
        loop do
          page = api(:get, "#{bucket_path}/objects", query: { prefix: prefix, cursor: cursor, limit: 100 })
          page.fetch("items").each { |object| yield object }
          cursor = page["nextCursor"]
          break if cursor.blank?
        end
      end

      def bucket_path
        "/applications/#{credential("GIGADRIVE_APPLICATION_ID")}/storage/buckets/#{@bucket}"
      end

      def api(method, path, query: {}, body: nil, allow_not_found: false, retried: false)
        uri = URI("#{api_base}#{path}")
        uri.query = URI.encode_www_form(query.compact) if query.compact.any?
        request = Net::HTTP.const_get(method.to_s.capitalize).new(uri)
        request["Authorization"] = "Bearer #{access_token}"
        request["Accept"] = "application/json"
        if body
          request["Content-Type"] = "application/json"
          request.body = JSON.generate(body)
        end

        response = http(uri) { |connection| connection.request(request) }
        case response
        when Net::HTTPSuccess
          response.body.present? ? JSON.parse(response.body) : {}
        when Net::HTTPUnauthorized
          raise RequestError, "File Storage refused the credential (401)" if retried
          @token_lock.synchronize { @token = nil }
          api(method, path, query: query, body: body, allow_not_found: allow_not_found, retried: true)
        when Net::HTTPNotFound
          return {} if allow_not_found
          raise RequestError, "File Storage #{method.upcase} #{uri.path} answered 404: #{response.body.to_s[0, 300]}"
        else
          raise RequestError, "File Storage #{method.upcase} #{uri.path} answered #{response.code}: #{response.body.to_s[0, 300]}"
        end
      end

      # Client credentials grant; tokens last five minutes.
      def access_token
        @token_lock.synchronize do
          if @token.nil? || Time.now >= @token_expires_at
            uri = URI("#{api_base}/oauth2/token")
            request = Net::HTTP::Post.new(uri)
            request.basic_auth(credential("GIGADRIVE_CLIENT_ID"), credential("GIGADRIVE_CLIENT_SECRET"))
            request.set_form_data(grant_type: "client_credentials")
            response = http(uri) { |connection| connection.request(request) }
            raise RequestError, "Getting a File Storage token failed (#{response.code})" unless response.is_a?(Net::HTTPSuccess)

            token = JSON.parse(response.body)
            @token = token.fetch("access_token")
            lifetime = token.fetch("expires_in", 300).to_i
            @token_expires_at = Time.now + lifetime - [ 30, lifetime / 2 ].min
          end
          @token
        end
      end

      def http(uri, &block)
        Net::HTTP.start(uri.host, uri.port, use_ssl: uri.scheme == "https", open_timeout: 5, read_timeout: 20, &block)
      end

      def raise_unless_ok(response, key)
        raise ActiveStorage::FileNotFoundError, key if response.is_a?(Net::HTTPNotFound)
        raise RequestError, "Reading #{key} failed (#{response.code})" unless response.is_a?(Net::HTTPSuccess)
      end

      def api_base
        ENV.fetch("GIGADRIVE_API_BASE_URL", DEFAULT_API).chomp("/")
      end

      def credential(name)
        ENV[name].presence or raise RequestError, "#{name} is not set. Gigadrive Network sets it in every deployed Function."
      end
  end
end
