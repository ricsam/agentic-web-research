#!/bin/sh
# Stands in for Chromium's own program in the image and limits the memory of
# each of its processes. A page that wants more loses its process, which ends
# only this page. Without the limit it would end the container, and with it
# everybody else's requests. The heaviest ordinary pages need about 350 MB.
ulimit -d 800000 # in kB, of which about 250 MB is what every process sets aside
exec "$0.bin" "$@"
