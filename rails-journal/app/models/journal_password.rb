# The one password that opens the journal, from JOURNAL_PASSWORD.
module JournalPassword
  extend self

  def configured?
    value.present?
  end

  # Compares digests, so the comparison takes the same time whatever the input.
  def matches?(attempt)
    configured? && ActiveSupport::SecurityUtils.secure_compare(
      Digest::SHA256.hexdigest(attempt.to_s), Digest::SHA256.hexdigest(value)
    )
  end

  # Stored in the session at sign-in and checked on every request, so changing
  # the password signs everyone out. It reveals nothing about the password.
  def fingerprint
    OpenSSL::HMAC.hexdigest("SHA256", Rails.application.secret_key_base, "journal-password:#{value}")
  end

  private
    def value
      ENV["JOURNAL_PASSWORD"].to_s
    end
end
