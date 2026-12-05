require_relative "boot"

require "rails"
require "active_model/railtie"
require "active_job/railtie"
require "active_record/railtie"
require "active_storage/engine"
require "action_controller/railtie"
require "action_view/railtie"

Bundler.require(*Rails.groups)

# Active Storage loads a service named in config/storage.yml with
# `require "active_storage/service/<name>_service"`, so lib/ has to be on the
# load path for lib/active_storage/service/gigadrive_service.rb.
$LOAD_PATH.unshift(File.expand_path("../lib", __dir__))

module RailsJournal
  class Application < Rails::Application
    config.load_defaults 8.1
    config.autoload_lib(ignore: %w[active_storage tasks])

    config.time_zone = ENV.fetch("TIME_ZONE", "UTC")

    # Attachments are shown as uploaded. The Ruby runtime has no libvips or
    # ImageMagick, so there are no variants and no image analysis, which would
    # also download every file again right after it was uploaded.
    config.active_storage.variant_processor = :disabled
    config.active_storage.analyzers = []
    config.active_storage.previewers = []

    # No background workers: the few jobs Rails would queue run in the request.
    config.active_job.queue_adapter = :inline
  end
end
