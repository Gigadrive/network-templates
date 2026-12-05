# Gigadrive Network runs `bin/rails assets:precompile` in every build of a
# Rails app, with the environment's database variables set. Making it migrate
# first means each deployment starts against the schema it expects, and a
# migration that fails stops the build before anything goes live.
#
# On your machine the variables are not set, so precompiling assets does not
# touch a database.
if ENV["GIGADRIVE_DATABASE_MAIN_URL"].present? && ENV["GIGADRIVE_DATABASE_MAIN_TOKEN"].present?
  namespace :gigadrive do
    task migrate: :environment do
      puts "Migrating the hosted database before precompiling assets"
      Rake::Task["db:migrate"].invoke
      puts "The database schema is at version #{ActiveRecord::Base.connection_pool.migration_context.current_version}"
    end
  end

  task "assets:precompile" => "gigadrive:migrate"
end
