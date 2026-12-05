# The session lives in an encrypted cookie. Over HTTPS it takes the `__Host-`
# prefix, so the browser only accepts it as Secure, for Path=/ and with no
# Domain: another app on the same parent domain cannot set or overwrite it.
production = Rails.env.production?

Rails.application.config.session_store :cookie_store,
  key: production ? "__Host-journal_session" : "journal_session",
  secure: production,
  same_site: :lax,
  expire_after: 30.days
