class Note < ApplicationRecord
  MAX_FILES = 10
  # A request to a Function carries at most 6 MiB, the form included.
  MAX_UPLOAD_BYTES = 5.megabytes
  PER_PAGE = 20

  has_many_attached :files, dependent: :purge

  normalizes :title, with: ->(title) { title.squish }
  normalizes :body, with: ->(body) { body.strip }

  validates :title, presence: true, length: { maximum: 120 }
  validates :body, length: { maximum: 20_000 }
  validate :files_within_limits

  scope :newest_first, -> { order(created_at: :desc, id: :desc) }

  def self.search(query)
    return all if query.blank?

    pattern = "%#{sanitize_sql_like(query.strip)}%"
    where("title LIKE :pattern OR body LIKE :pattern", pattern: pattern)
  end

  # Uploads each file to storage under a key that ends in its own file name,
  # so a download keeps the name, and attaches it. Saving the note stores the
  # attachments. The files are marked analyzed: there is no image tooling to
  # analyze them with, and analyzing would download each one again.
  def attach_uploads(uploads)
    uploads.compact_blank.each do |upload|
      filename = ActiveStorage::Filename.new(upload.original_filename.to_s).sanitized
      safe_name = filename.gsub(/[^\w.\-]+/, "-").squeeze("-").delete_prefix("-").presence || "file"
      files.attach(
        io: upload.tempfile,
        filename: filename,
        content_type: upload.content_type,
        key: "notes/#{SecureRandom.base36(20)}/#{safe_name.last(120)}",
        metadata: { analyzed: true }
      )
    end
  end

  private
    def files_within_limits
      if files.size > MAX_FILES
        errors.add(:files, "can hold at most #{MAX_FILES} files per note")
      end

      new_bytes = attachment_changes["files"]&.blobs&.sum(&:byte_size).to_i
      if new_bytes > MAX_UPLOAD_BYTES
        errors.add(:files, "can add at most #{MAX_UPLOAD_BYTES / 1.megabyte} MB at a time")
      end
    end
end
