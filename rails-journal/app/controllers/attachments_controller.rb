# Serves and removes a note's files. Links point here rather than at storage,
# so they keep working: each click checks the session and mints a fresh
# signed URL that lasts five minutes.
class AttachmentsController < ApplicationController
  include ActiveStorage::SetCurrent

  before_action :set_attachment

  def show
    disposition = params[:download].present? ? :attachment : :inline
    url = @attachment.blob.url(expires_in: 5.minutes, disposition: disposition)
    # Let the browser reuse the redirect while the signed URL is still valid.
    expires_in 4.minutes, private: true
    redirect_to url, allow_other_host: true
  rescue ActiveStorage::FileNotFoundError
    head :not_found
  end

  def destroy
    @attachment.purge
    redirect_to edit_note_path(@attachment.record), notice: "Removed #{@attachment.filename}."
  end

  private
    def set_attachment
      @attachment = ActiveStorage::Attachment.where(record_type: "Note").find(params[:id])
    end
end
