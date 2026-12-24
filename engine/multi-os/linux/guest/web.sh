# nginx as Alpine ships it, over TLS with a certificate check, and one real certificate. All of it needs a clock that knows the date.
# First an error in nginx's log, as early as can be: in second 0 of 1970 nginx dies of it.
echo "date: $(date -u '+%Y-%m-%d %H:%M')"
ip link set lo up; addgroup -S nginx 2>/dev/null; adduser -S -H -G nginx nginx 2>/dev/null; mkdir -p /run/nginx /var/lib/nginx/tmp /var/lib/nginx/logs; cd /tmp
up() { n=0; until nc -z 127.0.0.1 $1 2>/dev/null || [ $((n += 1)) = 1000 ]; do usleep 10000; done; }
echo 'daemon off; master_process off; error_log /tmp/error.log; events {} http { access_log off; server { listen 80; root /nowhere; } }' > a.conf
nginx -c /tmp/a.conf & N=$!; up 80; wget -qO- http://127.0.0.1/missing 2>&1 | tail -1; kill -QUIT $N 2>/dev/null; wait $N; echo "nginx after an early error: $?; its log: $(wc -l < error.log) lines, $(head -c 10 error.log)"
# The root certificate of Let's Encrypt, from Alpine's own bundle.
awk -v k=MIIFazCCA1OgAwIBAgIRAIIQz7DSQONZRGPgu2OCiwAwDQYJKoZIhvcNAQELBQAw '/BEGIN/ { b = $0; next } b { on = $0 == k; if (on) print b; b = "" } on' /etc/ssl/certs/ca-certificates.crt > root.pem
echo "$(openssl x509 -in root.pem -noout -subject): $(openssl verify -CAfile root.pem root.pem 2>&1 | grep -oE 'OK$|error [0-9]+ .*')"
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout key -out cert -subj /CN=localhost -addext subjectAltName=DNS:localhost -not_before 20260101000000Z -not_after 20280101000000Z 2>/dev/null
echo 'daemon off; worker_processes 2; error_log /tmp/error.log; events {} http { access_log off; server { listen 443 ssl; ssl_certificate /tmp/cert; ssl_certificate_key /tmp/key; location / { return 200 "hello over TLS\n"; } } }' > b.conf
nginx -c /tmp/b.conf & N=$!; up 443
printf 'GET / HTTP/1.0\r\n\r\n' | openssl s_client -quiet -connect localhost:443 -servername localhost -verify_hostname localhost -CAfile cert -verify_return_error 2>&1 | grep -E "^HTTP|hello|verify error"
kill -QUIT $N 2>/dev/null; wait $N; echo "nginx with TLS: $?"
