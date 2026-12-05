require "active_storage/service/gigadrive_service"

class ApplicationController < ActionController::Base
  SESSION_LIFETIME = 30.days

  # Forms carry Rails' CSRF token and Rails checks the Origin header. Every app
  # on gigadrive.app shares a parent domain and counts as the same site, so
  # also refuse a change that the browser says came from another origin.
  before_action :refuse_cross_origin_writes
  before_action :require_sign_in

  helper_method :signed_in?

  rescue_from ActiveStorage::Service::GigadriveService::RequestError, with: :storage_unavailable

  private
    def refuse_cross_origin_writes
      return if request.get? || request.head?

      fetch_site = request.headers["Sec-Fetch-Site"]
      head :forbidden if fetch_site.present? && fetch_site != "same-origin"
    end

    def require_sign_in
      redirect_to sign_in_path unless signed_in?
    end

    # The session holds the time it was issued and a fingerprint of the
    # password. A copied cookie stops working after SESSION_LIFETIME, and every
    # session ends when the password changes.
    def signed_in?
      return @signed_in if defined?(@signed_in)

      issued_at = session[:signed_in_at].to_i
      @signed_in = JournalPassword.configured? &&
        issued_at > SESSION_LIFETIME.ago.to_i && issued_at <= Time.now.to_i + 60 &&
        ActiveSupport::SecurityUtils.secure_compare(session[:password_fingerprint].to_s, JournalPassword.fingerprint)
    end

    def storage_unavailable(error)
      Rails.logger.error("File Storage: #{error.message}")
      flash.now[:alert] = "File Storage could not be reached. Try again in a moment."
      render "shared/storage_unavailable", status: :service_unavailable
    end
end
