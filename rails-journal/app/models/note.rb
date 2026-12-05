class Note < ApplicationRecord
  MAX_FILES = 10
  # A request to a Function carries at most 6 MiB, the form included.
  MAX_UPLOAD_BYTES = 5.megabytes
  PER_PAGE = 20

  has_many_attached :files, dependent: :purge

  # Files from the form that the validations check before they are stored.
  attr_writer :new_uploads

  normalizes :title, with: ->(title) { title.squish }
  normalizes :body, with: ->(body) { body.strip }

  validates :title, presence: true, length: { maximum: 120 }
  validates :body, length: { maximum: 20_000 }
  validate :uploads_within_limits

  scope :newest_first, -> { order(created_at: :desc, id: :desc) }

  def self.search(query)
    return all if query.blank?

    # sanitize_sql_like escapes % and _ with a backslash; SQLite only honours
    # that with an explicit ESCAPE clause.
    pattern = "%#{sanitize_sql_like(query.strip)}%"
    where("title LIKE :pattern ESCAPE '\\' OR body LIKE :pattern ESCAPE '\\'", pattern: pattern)
  end

  # Saves the note together with new files. The files are uploaded first and
  # only then recorded, so a storage failure leaves no note pointing at a file
  # that never arrived: the note is not saved, and objects that did arrive are
  # deleted again.
  def save_with_uploads(uploads)
    self.new_uploads = uploads
    return false unless valid?

    blobs = []
    uploads.each { |upload| blobs << upload_blob(upload) }
    self.new_uploads = []

    transaction do
      files.attach(blobs) if blobs.any?
      save!
    end
    true
  rescue StandardError
    blobs&.each { |blob| blob.delete rescue nil }
    raise
  end

  def new_uploads
    @new_uploads || []
  end

  private
    # Uploads one file under a key that ends in a version of its name, so the
    # signed URL ends in it too, and returns the blob unsaved. It is marked
    # analyzed: there is no image tooling to analyze it with, and analyzing
    # would download it again.
    def upload_blob(upload)
      filename = ActiveStorage::Filename.new(upload.original_filename.to_s).sanitized
      safe_name = filename.gsub(/[^\w.\-]+/, "-").squeeze("-").delete_prefix("-").last(120)
      # A name of only dots would be a `.` or `..` path segment, which File Storage refuses.
      safe_name = "file" if safe_name.blank? || safe_name.match?(/\A\.+\z/)

      blob = ActiveStorage::Blob.build_after_unfurling(
        io: upload.tempfile,
        filename: filename,
        content_type: upload.content_type,
        key: "notes/#{SecureRandom.base36(20)}/#{safe_name}",
        metadata: { analyzed: true },
        record: self
      )
      blob.upload_without_unfurling(upload.tempfile)
      blob
    end

    def uploads_within_limits
      return if new_uploads.empty?

      if (empty = new_uploads.select { |upload| upload.size.zero? }).any?
        errors.add(:base, "#{empty.map(&:original_filename).to_sentence} #{empty.one? ? "is" : "are"} empty. Choose a file with something in it.")
      end

      existing = persisted? ? files.attachments.size : 0
      if existing + new_uploads.size > MAX_FILES
        errors.add(:files, "can hold at most #{MAX_FILES} files per note")
      end

      if new_uploads.sum(&:size) > MAX_UPLOAD_BYTES
        errors.add(:files, "can add at most #{MAX_UPLOAD_BYTES / 1.megabyte} MB at a time")
      end
    end
end
