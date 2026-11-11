# Sourced by serve.sh / serve_pan.sh (needs $here). HTTPS=1 serves the explorer over HTTPS (src/Tls.jl):
#   TLS_CERT / TLS_KEY   PEM certificate and key to use (e.g. from mkcert or Let's Encrypt), or
#   (neither)            a self-signed certificate made once in $here/.tls for this host's name and addresses, plus TLS_SAN entries
#                        (e.g. TLS_SAN="DNS:explorer.lab,IP:10.0.0.5"). Browsers warn about it until you trust .tls/fe.crt.
# Sets scheme=http|https and, for HTTPS, exports FE_TLS_CERT / FE_TLS_KEY for the server.
scheme=http
if [[ "${HTTPS:-0}" == 1 ]]; then
    cert="${TLS_CERT:-$here/.tls/fe.crt}"; key="${TLS_KEY:-$here/.tls/fe.key}"
    if [[ -z "${TLS_CERT:-}${TLS_KEY:-}" && ! -f "$cert" ]]; then
        command -v openssl >/dev/null || { echo "HTTPS=1 needs openssl to make a certificate (or set TLS_CERT and TLS_KEY)"; exit 1; }
        name="$(hostname)"; san="DNS:localhost,IP:127.0.0.1,DNS:$name"
        ips="$(hostname -I 2>/dev/null || true)"                                  # Linux
        [[ -z "$ips" ]] && ips="$(ipconfig getifaddr en0 2>/dev/null || true)"   # macOS
        for ip in $ips; do [[ "$ip" == *:* ]] || san="$san,IP:$ip"; done
        [[ -n "${TLS_SAN:-}" ]] && san="$san,$TLS_SAN"
        mkdir -p "$here/.tls"; chmod 700 "$here/.tls"
        cfg="$(mktemp)"
        printf '[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=%s\n[ext]\nsubjectAltName=%s\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n' "$name" "$san" > "$cfg"
        openssl req -x509 -newkey rsa:2048 -nodes -days 825 -config "$cfg" -keyout "$key" -out "$cert" 2>/dev/null \
            || { rm -f "$cfg"; echo "could not make a certificate in $here/.tls"; exit 1; }
        rm -f "$cfg"; chmod 600 "$key"
        echo "made a self-signed certificate $cert for $san (valid 825 days; delete .tls/ to make a new one)"
    fi
    [[ -f "$cert" && -f "$key" ]] || { echo "HTTPS=1: missing certificate or key ($cert, $key)"; exit 1; }
    export FE_TLS_CERT="$cert" FE_TLS_KEY="$key"; scheme=https
fi

# The addresses other machines use when the server listens on every interface (call after host / port / scheme are set).
reachable_urls() {
    [[ "$host" == 0.0.0.0 || "$host" == "::" ]] || return 0
    local ips; ips="$(hostname -I 2>/dev/null || true)"; [[ -z "$ips" ]] && ips="$(ipconfig getifaddr en0 2>/dev/null || true)"
    for ip in $ips; do [[ "$ip" == *:* ]] || echo "  from other machines: $scheme://$ip:$port"; done
    echo "  (if they cannot connect, open TCP port $port in this machine's firewall)"
}
