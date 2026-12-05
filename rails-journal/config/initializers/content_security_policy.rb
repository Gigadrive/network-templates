# Attachments are shown from short-lived signed URLs on the File Storage host,
# so images may load over HTTPS from elsewhere. Nothing else may.
Rails.application.configure do
  config.content_security_policy do |policy|
    policy.default_src :self
    policy.img_src     :self, :https, :data
    policy.media_src   :self, :https
    policy.style_src   :self
    policy.script_src  :none
    policy.object_src  :none
    policy.frame_ancestors :none
    policy.base_uri    :self
    policy.form_action :self
  end
end
