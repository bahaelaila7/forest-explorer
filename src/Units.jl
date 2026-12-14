"""
    Units

A vegetation source whose raster ids are MICRO-STANDS that hold stand statistics and no tree list (standmap `g33_unit_stats.py`).
A micro-stand's statistics are read from the stand embedding's latent:

    statistics(u) = Σ_j  w_j(m_u) · head(s_j)

over the draws `s_j` of the latent (the bank's stand embeddings), `head` the model's stand-table decoder at a draw (by slot = species key ×
2-inch class: stems and basal area an acre, height, crown ratio; stored), and `w(m) = softmax(G (m − centre) + c)` the importance weight of
each draw given the micro-stand's reading `m` of its AlphaEarth vectors (stored for every micro-stand). Nothing is decoded at an averaged
embedding, and no tree list is involved.

Files (raw little-endian, written row by row, read here column by column; the micro-stands' readings stay on disk and are read one at a time): `unit_means.f32` [units × k], `unit_attrs.f32` [units × 5],
`unit_px.u32`, `head_centre.f32`, `head_G.f32` [bank × k], `head_c.f32`, `bank_{stems,ba,sh,sc}.f32` [bank × slots], `source.json`.
"""
module Units

export UnitStats, load, reading, weights, table, cohorts, pool_minor

const BA_FT2 = 0.005454          # ft² of basal area per in² of diameter (as standmap)

struct UnitStats
    n::Int; k::Int; nb::Int; ns::Int; ncls::Int
    means::IOStream              # unit_means.f32: k Float32 a micro-stand, read where asked (a region has millions of micro-stands)
    lk::ReentrantLock
    attrs::Matrix{Float32}       # (5, n): the rows are `attr_names`
    attr_names::Vector{String}
    px::Vector{UInt32}
    centre::Vector{Float32}; G::Matrix{Float32}; c::Vector{Float32}                              # G (k, bank)
    stems::Matrix{Float32}; ba::Matrix{Float32}; sh::Matrix{Float32}; sc::Matrix{Float32}       # (slots, bank); sh, sc: stems × height, stems × crown ratio
    sym::Vector{String}; group::Vector{Int}
    age::Dict{Int,Tuple{Float64,Float64}}; to_bh::Float64; keep::Float64; ac_ha::Float64
    minor::Float64               # a species under this share of a stand's basal area counts under the leading species of its major group (0: none)
end

_read(path, ::Type{T}, dims) where {T} = open(io -> read!(io, Array{T}(undef, dims)), path)

"The reading of micro-stand `i` (1-based) of its AlphaEarth vectors: what its weights are a function of."
function reading(u::UnitStats, i::Integer)
    (1 <= i <= u.n) || throw(BoundsError(1:u.n, i)); m = Vector{Float32}(undef, u.k)
    lock(u.lk) do; seek(u.means, 4 * u.k * (i - 1)); read!(u.means, m); end
    m
end

function load(dir::AbstractString, info)
    n, k, nb, ns = Int(info.units), Int(info.k), Int(info.bank), Int(info.slots); names = String.(info.attrs)
    f(name) = joinpath(dir, name)
    for (name, bytes) in (("unit_means.f32", 4n * k), ("unit_attrs.f32", 4n * length(names)), ("unit_px.u32", 4n), ("head_G.f32", 4nb * k), ("bank_stems.f32", 4nb * ns))
        filesize(f(name)) == bytes || error("$(f(name)): $(filesize(f(name))) bytes, expected $bytes")
    end
    age = Dict{Int,Tuple{Float64,Float64}}(parse(Int, String(g)) => (Float64(v.a), Float64(v.b)) for (g, v) in pairs(info.age_relation))
    UnitStats(n, k, nb, ns, Int(info.classes), open(f("unit_means.f32"), "r"), ReentrantLock(), _read(f("unit_attrs.f32"), Float32, (length(names), n)), names, _read(f("unit_px.u32"), UInt32, (n,)),
              _read(f("head_centre.f32"), Float32, (k,)), _read(f("head_G.f32"), Float32, (k, nb)), _read(f("head_c.f32"), Float32, (nb,)),
              _read(f("bank_stems.f32"), Float32, (ns, nb)), _read(f("bank_ba.f32"), Float32, (ns, nb)), _read(f("bank_sh.f32"), Float32, (ns, nb)), _read(f("bank_sc.f32"), Float32, (ns, nb)),
              String.(info.slot_sym), Int.(info.slot_group), age, Float64(info.to_breast_height_years), Float64(info.keep), Float64(get(info, :ac_ha, 2.47105)),
              Float64(get(info, :minor, 0.0)))
end

"The importance weights of the draws given micro-stand `i` (1-based): softmax(G (m − centre) + c), in Float64; they add to 1."
function weights(u::UnitStats, i::Integer)
    d = Float64.(reading(u, i)) .- Float64.(u.centre); l = Vector{Float64}(undef, u.nb)
    @inbounds for j in 1:u.nb
        s = Float64(u.c[j]); for a in 1:u.k; s += Float64(u.G[a, j]) * d[a]; end; l[j] = s
    end
    m = maximum(l); l .= exp.(l .- m); l ./= sum(l); l
end

"The expected table by slot under weights `w` (over the draws): stems and basal area an acre, stems × height, stems × crown ratio."
function table(u::UnitStats, w::AbstractVector{<:Real})
    S = zeros(u.ns); B = zeros(u.ns); SH = zeros(u.ns); SC = zeros(u.ns)
    @inbounds for j in 1:u.nb
        wj = Float64(w[j]); wj == 0 && continue
        for s in 1:u.ns
            S[s] += wj * u.stems[s, j]; B[s] += wj * u.ba[s, j]; SH[s] += wj * u.sh[s, j]; SC[s] += wj * u.sc[s, j]
        end
    end
    S, B, SH, SC
end

"""
An expected table spreads a stand over a long tail of species, each with a little (the species that MAY be there). A species with less than
`share` of the stand's basal area counts under the leading species of its major group in this stand (the largest by basal area; of equal ones the
first by symbol), class by class: the group's stems and basal area by 2-inch class stay whole. -> the symbols pooled, and the leader of every
major group. standmap `g33_unit_stats.pool_minor`, the same rule.
"""
function pool_minor(u::UnitStats, B, share::Float64)
    minor = Set{String}(); lead = Dict{Int,String}(); share > 0 || return minor, lead
    by = Dict{String,Float64}(); byg = Dict{Tuple{Int,String},Float64}(); names = String[]       # a catch-all symbol can sit in two major groups: a group's leader is read on its own slots
    @inbounds for s in 1:u.ns
        haskey(by, u.sym[s]) || push!(names, u.sym[s]); by[u.sym[s]] = get(by, u.sym[s], 0.0) + B[s]
        k = (u.group[s], u.sym[s]); byg[k] = get(byg, k, 0.0) + B[s]
    end
    total = 0.0; for n in names; total += by[n]; end                # summed in the slots' order, as the reference does
    for k in sort(collect(keys(byg)); by = k -> (-byg[k], k[2])); get!(lead, k[1], k[2]); end
    for n in names; by[n] >= share * total || push!(minor, n); end
    minor, lead
end

"""
The table as cohorts for the Pan engines (standmap `g29_fe_source.cohorts_of`, the same rule): slots merged by symbol and 2-inch class, the
minor species pooled first (`pool_minor`), the largest by basal area kept until they hold `keep` of the basal area and of the stems, their stems then raised by one factor so that the stand's
basal area is whole. Rows: sym, age (yr), tph (trees per ha), qmd_cm, ht_m, cr (fraction).
"""
function cohorts(u::UnitStats, S, B, SH, SC; minor::Float64 = u.minor)
    acc = Dict{Tuple{String,Int},NTuple{4,Float64}}(); grp = Dict{Tuple{String,Int},Int}(); order = Tuple{String,Int}[]
    small, lead = pool_minor(u, B, minor)
    @inbounds for s in 1:u.ns
        S[s] > 0 || continue
        key = ((u.sym[s] in small) ? lead[u.group[s]] : u.sym[s], (s - 1) % u.ncls)
        if haskey(acc, key); a = acc[key]; acc[key] = (a[1] + S[s], a[2] + B[s], a[3] + SH[s], a[4] + SC[s])
        else; acc[key] = (S[s], B[s], SH[s], SC[s]); grp[key] = u.group[s]; push!(order, key); end
    end
    out = Dict{String,Any}[]; isempty(order) && return out
    sort!(order; by = key -> -acc[key][2], alg = MergeSort)                      # stable: equal basal areas stay in slot order
    tb = sum(v[2] for v in values(acc)); ts = sum(v[1] for v in values(acc)); cb = 0.0; cs = 0.0
    for key in order
        n, b, h, c = acc[key]
        (cb >= u.keep * tb && cs >= u.keep * ts) && break
        cb += b; cs += n; d = sqrt(b / (BA_FT2 * n)); a, sl = u.age[grp[key]]
        push!(out, Dict{String,Any}("sym" => key[1], "age" => round(exp(a + sl * log(d)) + u.to_bh; digits = 1), "tph" => n * u.ac_ha, "qmd_cm" => round(d * 2.54; digits = 2),
                                    "ht_m" => round(h / n * 0.3048; digits = 2), "cr" => round(c / n / 100.0; digits = 3)))
    end
    for r in out; r["tph"] = round(r["tph"] * tb / cb; digits = 3); end
    out
end

end # module
