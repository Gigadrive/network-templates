require "active_support/core_ext/integer/time"

Rails.application.configure do
  config.enable_reloading = false
  config.eager_load = true
  config.consider_all_requests_local = false
  config.action_controller.perform_caching = true

  # Compiled assets carry a digest in their name, so they can be cached for good.
  config.public_file_server.headers = { "cache-control" => "public, max-age=#{1.year.to_i}" }

  # Attachments go to the environment's bucket (config/storage.yml).
  config.active_storage.service = :gigadrive

  # Gigadrive Network terminates TLS in front of the Function.
  config.assume_ssl = true
  config.force_ssl = true
  config.ssl_options = { redirect: { exclude: ->(request) { request.path == "/up" } } }

  config.log_tags = [ :request_id ]
  config.logger = ActiveSupport::TaggedLogging.logger(STDOUT)
  config.log_level = :info
  config.silence_healthcheck_path = "/up"
  config.active_support.report_deprecations = false

  # Each copy of the Function keeps its own cache in memory. Only the sign-in
  # rate limit uses it.
  config.cache_store = :memory_store

  config.i18n.fallbacks = true
  config.active_record.dump_schema_after_migration = false
  config.active_record.attributes_for_inspect = [ :id ]
end
