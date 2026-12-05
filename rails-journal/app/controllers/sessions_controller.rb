class SessionsController < ApplicationController
  skip_before_action :require_sign_in
  rate_limit to: 10, within: 5.minutes, only: :create,
    with: -> { redirect_to sign_in_path, alert: "Too many attempts. Wait a few minutes and try again." }

  def new
    redirect_to root_path if signed_in?
  end

  def create
    if JournalPassword.matches?(params[:password])
      reset_session
      session[:signed_in_at] = Time.now.to_i
      session[:password_fingerprint] = JournalPassword.fingerprint
      redirect_to root_path
    else
      # A wrong guess costs time, which slows down anyone trying many.
      sleep 0.5
      flash.now[:alert] = JournalPassword.configured? ? "That password is not right." : "The journal has no password yet."
      render :new, status: :unprocessable_content
    end
  end

  def destroy
    reset_session
    redirect_to sign_in_path, notice: "Signed out."
  end
end
