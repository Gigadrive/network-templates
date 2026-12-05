# Used by `bin/dev` on your machine only. On Gigadrive Network the platform
# starts Puma itself, chooses the port and ignores this file.
threads 3, 3
port 3000
plugin :tmp_restart
