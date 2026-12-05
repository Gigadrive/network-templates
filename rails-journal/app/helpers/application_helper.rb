module ApplicationHelper
  # Browsers can show these inline; everything else is offered as a download.
  def inline_image?(attachment)
    attachment.content_type.to_s.in?(%w[image/png image/jpeg image/gif image/webp image/avif])
  end

  def file_label(attachment)
    extension = File.extname(attachment.filename.to_s).delete(".").upcase
    extension.presence&.first(4) || "FILE"
  end

  def note_day(time)
    case time.to_date
    when Time.zone.today then "Today"
    when Time.zone.yesterday then "Yesterday"
    else time.strftime("%A, %-d %B %Y")
    end
  end
end
