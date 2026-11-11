"""
HTTPS for the explorer (opt-in): set FE_TLS_CERT and FE_TLS_KEY to PEM files (serve.sh / serve_pan.sh do it with HTTPS=1).

Oxygen (1.11) always starts a plain HTTP listener from a host and a port, and HTTP (2.x) serves TLS only on a TLS listener. So with TLS
on, Oxygen's plain listener stays on loopback (127.0.0.1:plain_port, for local tools), and Oxygen's own fully configured stream handler
(router and middleware, captured through serve's `handler` keyword) is served a second time on a TLS listener at host:port. Every
route behaves exactly as over plain HTTP.
"""
module Tls

using Oxygen, HTTP

const SERVER = Ref{Any}(nothing)

tls_files() = (get(ENV, "FE_TLS_CERT", ""), get(ENV, "FE_TLS_KEY", ""))
enabled() = all(!isempty, tls_files())
hostport(host, port) = occursin(':', host) ? "[$host]:$port" : "$host:$port"   # IPv6 literals need brackets

"""Start the app: HTTPS on host:port, plain HTTP on 127.0.0.1:plain_port only. Extra keywords go to Oxygen's serve."""
function serve_tls(; host::AbstractString, port::Integer, plain_port::Integer, kwargs...)
    cert, key = tls_files()
    isfile(cert) || error("FE_TLS_CERT: no such file: $cert")
    isfile(key) || error("FE_TLS_KEY: no such file: $key")
    plain_port == port && error("the plain HTTP port must differ from the HTTPS port ($port)")
    captured = Ref{Any}(nothing)
    capture(mw) = (h = Oxygen.Core.stream_handler(mw); captured[] = h; h)
    serve(; host = "127.0.0.1", port = plain_port, async = true, handler = capture,
            external_url = "https://" * hostport(host, port), kwargs...)
    captured[] === nothing && error("Oxygen did not build its request handler")
    cfg = HTTP.TLS.Config(; cert_file = cert, key_file = key, verify_peer = false)   # server side: no client certificates
    SERVER[] = HTTP.listen!(captured[], HTTP.TLS.listen("tcp", hostport(host, port), cfg))
    return SERVER[]
end

"Close the HTTPS listener (Oxygen's terminate() closes the plain one)."
function close_tls()
    s = SERVER[]
    s === nothing && return nothing
    try
        close(s)
    catch
    end
    SERVER[] = nothing
    return nothing
end

end # module
