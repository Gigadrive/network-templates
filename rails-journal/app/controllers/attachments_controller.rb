# Serves and removes a note's files. Links point here rather than at storage,
# so they keep working: each click checks the session and redirects to a
# signed URL that lasts five minutes (the storage service reuses one for up
# to four minutes, so a page of thumbnails does not sign each one again).
class AttachmentsController < ApplicationController
  include ActiveStorage::SetCurrent

  before_action :set_attachment

  def show
    redirect_to @attachment.blob.url(expires_in: 5.minutes), allow_other_host: true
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
