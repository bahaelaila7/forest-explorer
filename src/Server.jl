# Included into ForestExplorer. HTTP layer (Oxygen): dynamic tiles + AOI API.

using Oxygen, HTTP, JSON3
import PNGFiles
import ArchGDAL

const APP = Ref{App}()
# Raster vegetation sources beside TreeMap (ForestExplorer.init_raster_source), by id. A request names its source (`source`); the handlers below
# read the app of the request through `_app()`, which the route sets for its task with `with_source`.
const APPS = Dict{String,App}()
_app() = (id = get(task_local_storage(), :fe_source, ""); isempty(id) ? APP[] : APPS[id])
function with_source(f, id)
    id = id === nothing ? "" : String(id); (isempty(id) || id == APP[].id) && return f()
    haskey(APPS, id) || error("unknown vegetation source \"$id\"")
    task_local_storage(f, :fe_source, id)
end
"The Pan plot id of a raster id: the FIA plot behind it (TreeMap), or the id itself for a source of cohort tables."
_cn(app::App, rec) = app.cohorts === nothing ? string(rec.plt_cn) : "ae:$(rec.tm_id)"
const MAX_SIM_UNITS = 1000         # micro-stands of a statistics source simulated in one request (each is one cohort table; the largest by area first)
_max_sim(app::App) = app.units === nothing ? MAX_SIM_PLOTS : MAX_SIM_UNITS
"The cohort tables of plots of a cohort source (cn => rows as the Pan worker reads them; a bare id: no rows); nothing for TreeMap."
function _source_cohorts(app, cns)
    if app.units !== nothing                                   # a micro-stand's cohorts: its statistics of the latent (Units.jl), computed here
        u = app.units; out = Dict{String,Any}(); lk = ReentrantLock()
        Threads.@threads for cn in collect(cns)
            local i = parse(Int, cn[5:end])                    # 0: bare forest land (no trees; the engines start it empty)
            local rows = i == 0 ? Dict{String,Any}[] : Units.cohorts(u, Units.table(u, Units.weights(u, i))...); lock(() -> (out[cn] = rows), lk)
        end
        return out
    end
    app.cohorts === nothing && return nothing
    Dict{String,Any}(cn => [Dict("sym" => String(r[1]), "age" => Float64(r[2]), "tph" => Float64(r[3]), "qmd_cm" => Float64(r[4]), "ht_m" => Float64(r[5]), "cr" => Float64(r[6]))
                            for r in get(app.cohorts, parse(Int, cn[4:end]), ())] for cn in cns)
end
# TreeMap's plots as stand tables, for the engine that starts from those (HBAD4P): the plots' measured trees (standmap g69, whose file also holds the crew's
# stand age and origin). The other Pan engines start from the plots' own records, which the worker reads by the CN.
# The settings read from the environment (this one, FE_OWNER_TIF, FE_SITE_TIF, ECO_L4_SHP, FE_COUNTY_STANDS) are functions, read again when the
# module is loaded (`_read_settings!`, called by the module's __init__): a package's top level runs once, when it is compiled, and its values are
# stored with the compiled code, so a setting given at a later start was ignored until the package happened to be compiled again.
_treemap_tables_setting() = get(ENV, "FE_TREEMAP_TABLES") do
    joinpath(get(ENV, "WORKSPACE", normpath(joinpath(@__DIR__, "..", "..", "..", ".."))), "standmap", "data", "derived", "treemap_tables", "gafl_2022.json")
end
const TREEMAP_TABLES = Ref(_treemap_tables_setting())
const _TREEMAP_TABLES = Dict{String,Any}(); const _TREEMAP_LOCK = ReentrantLock()
_treemap_tables() = lock(_TREEMAP_LOCK) do
    f = TREEMAP_TABLES[]; isfile(f) || error("HBAD4P starts from stand tables, and the file of TreeMap's is not there ($f; standmap scripts/g69_treemap_tables.py makes it)")
    get!(_TREEMAP_TABLES, f) do
        j = JSON3.read(read(f, String)); String.(j.fields) == ["sym", "age", "tph", "qmd_cm", "ht_m", "cr"] || error("$f: the columns are not those of a stand table")
        (stands = Dict{String,Any}(String(k) => v for (k, v) in j.stands), records = Dict{String,Any}(String(k) => v for (k, v) in j.records))
    end
end
_table_rows(rows) = [Dict("sym" => String(r[1]), "age" => Float64(r[2]), "tph" => Float64(r[3]), "qmd_cm" => Float64(r[4]), "ht_m" => Float64(r[5]), "cr" => Float64(r[6])) for r in rows]
"What plots of a source start from: (cns that can start, their cohort tables or nothing, stand ages, chances of being planted, a note on those left out)."
function _source_start(app, engine, cns)
    (engine == "pan-hbad4p" && app.cohorts === nothing && app.units === nothing) || return (; cns, cohorts = _source_cohorts(app, cns), stand_age = nothing, planted_chance = nothing, measured = false, note = nothing)
    T = _treemap_tables(); have = [cn for cn in cns if haskey(T.stands, cn)]; rec = Dict(cn => T.records[cn] for cn in have if haskey(T.records, cn)); n = length(cns) - length(have)
    (; cns = have, cohorts = Dict{String,Any}(cn => _table_rows(T.stands[cn]) for cn in have), stand_age = Dict(cn => Float64(r.age) for (cn, r) in rec if get(r, :age, nothing) !== nothing),
       planted_chance = Dict(cn => Float64(r.planted_chance) for (cn, r) in rec), measured = true, note = n == 0 ? nothing : "$n of $(length(cns)) TreeMap plots have no stand table (the tables are of the plots on the map of Georgia and Florida); they were not simulated")
end
const _MEASURED = "initial vegetation: TreeMap 2022 CONUS (each FIA plot's trees as measured, in 1997 to 2022, standing for the ground in 2022 as TreeMap means them; ages read from diameters)"
const _GENERATED = "initial vegetation: generative stand cohorts (TreeMap-independent)"
"The engine's notes, its words for a stand table replaced where the tables are TreeMap's measured trees."
_start_notes(s, w) = s.measured ? String[(s.note === nothing ? String[] : [s.note]); [startswith(x, _GENERATED) ? _MEASURED * replace(x[ncodeunits(_GENERATED)+1:end], "state of" => "started in") : x for x in w]] : w
"The engine's note on the initial vegetation, worded for a raster source of cohort tables (the worker words it for the stand layer's cohorts)."
function _source_notes(app::App, warnings)
    (app.cohorts === nothing && app.units === nothing) && return warnings
    pre = "initial vegetation: generative stand cohorts (TreeMap-independent)"
    how = app.units === nothing ? "micro-stands, each the stand table of an FIA plot drawn by its AlphaEarth vectors" : "micro-stands, each a stand table read from the stand embedding: the model's decoded tables at the latent's draws, weighted by their fit to the micro-stand's AlphaEarth vectors; no tree list"
    String[startswith(w, pre) ? "initial vegetation: $(app.info.name) ($how; TreeMap-independent)" * w[ncodeunits(pre)+1:end] : w for w in warnings]
end
# Bare land that was forest and was not converted (class 2 of a source's forest-land classes): eligible for planting. One colour, the rest clear.
const BARE_CLASS = 0x02
const BARE_RGBA = Color.RGBA{Color.N0f8}(Color.N0f8(0xf5 / 255), Color.N0f8(0x7c / 255), Color.N0f8(0x00 / 255), Color.N0f8(1))
# Converted ground (class 3): it was forest, or holds trees, and is developed or farm land or a road by the source's year: not forest land, so no
# stand and no vegetation. Shown in grey so that such an opening is not read as ground the map left out.
const CONVERTED_CLASS = 0x03
const CONVERTED_RGBA = Color.RGBA{Color.N0f8}(Color.N0f8(0x9e / 255), Color.N0f8(0x9e / 255), Color.N0f8(0x9e / 255), Color.N0f8(1))
const LAND_TILE_KINDS = Dict("bare" => (BARE_CLASS, BARE_RGBA), "converted" => (CONVERTED_CLASS, CONVERTED_RGBA))
# Why converted ground is converted (standmap g23c `reasons`, a source's land_reason.tif): one of ten explanations in the low four bits (9: a recent
# forest loss under a pasture type, marked apart as potential forest), and in
# the bits above when it last stood with trees (an index into the source's land.reasons.last_seen). The page's legend holds the same colours.
_rgba(hex::UInt32) = Color.RGBA{Color.N0f8}(Color.N0f8(((hex >> 16) & 0xff) / 255), Color.N0f8(((hex >> 8) & 0xff) / 255), Color.N0f8((hex & 0xff) / 255), Color.N0f8(1))
const REASON_RGBA = Dict{UInt8,Color.RGBA{Color.N0f8}}(0x01 => _rgba(0x004d4d4d), 0x02 => _rgba(0x00f48fb1), 0x03 => _rgba(0x00c2185b), 0x04 => _rgba(0x00dce775), 0x05 => _rgba(0x00fdd835),
                                                       0x06 => _rgba(0x008d6e63), 0x07 => _rgba(0x00bdbdbd), 0x08 => _rgba(0x007e57c2), 0x09 => _rgba(0x0000bcd4), 0x0a => _rgba(0x00ff7043))     # 10: cleared long ago, no trees since (standmap G81 am. 2)
const LAND_REASON = Dict{String,Union{Nothing,Raster.RasterCtx}}()
"The raster of explanations of a source's converted ground, where the source has one."
_land_reason(app::App) = get!(LAND_REASON, app.id) do
    p = joinpath(app.datadir, "land_reason.tif"); isfile(p) ? Raster.RasterCtx(p) : nothing
end
_reason_image(codes::AbstractMatrix{UInt8}) = (clear = Color.RGBA{Color.N0f8}(0, 0, 0, 0); map(c -> (c == 0x00 || c == 0xff) ? clear : get(REASON_RGBA, c & 0x0f, CONVERTED_RGBA), codes))
# Proposed changes to the forest-land rule (standmap G81, a source's land_change.tif, where it is there): 1 = would become forest land (a farm-typed
# pixel inside a clearing), 2 = would leave forest land (cleared long ago, no trees since), 3 = both in turn (it leaves). Nothing of the source's
# land, stands or vegetation is changed by it: an overlay to look at.
const LAND_CHANGE = Dict{String,Union{Nothing,Raster.RasterCtx}}()
_land_change(app::App) = get!(LAND_CHANGE, app.id) do
    p = joinpath(app.datadir, "land_change.tif"); isfile(p) ? Raster.RasterCtx(p) : nothing
end
const CHANGE_RGBA = Dict{UInt8,Color.RGBA{Color.N0f8}}(0x01 => _rgba(0x0000e676), 0x02 => _rgba(0x00ff1744), 0x03 => _rgba(0x00ff1744))
_change_image(codes::AbstractMatrix{UInt8}) = (clear = Color.RGBA{Color.N0f8}(0, 0, 0, 0); map(c -> get(CHANGE_RGBA, c, clear), codes))
"An explanation code in words, by the source's land.reasons (names, why, last_seen): (code, name, why, last_seen); nothing for no code."
function _reason_decode(code::Integer, reasons)
    (code == 0 || code == 255 || reasons === nothing) && return nothing
    k = string(code & 0x0f); l = Int(code >> 4) + 1; seen = get(reasons, :last_seen, String[])
    (; code = Int(code & 0x0f), name = String(get(get(reasons, :names, (;)), Symbol(k), "converted")), why = String(get(get(reasons, :why, (;)), Symbol(k), "")),
       last_seen = l <= length(seen) ? String(seen[l]) : "")
end
const LAND_CLASS_NAMES = Dict(0 => "other ground (never forest by the layers, marsh, water)", 1 => "forest land with trees", 2 => "bare forest land: cleared, not converted", 3 => "converted: was forest or holds trees, now developed or farm land or a road")
"What a source's forest-land classes say at a point: the class, and for converted ground its explanation."
function _land_at(app::App, lon::Real, lat::Real)
    c = Int(Raster.class_at(app.land, lon, lat)); c == 255 && return (; source = app.id, class = nothing, name = "outside the source's ground", reason = nothing)
    r = c == 3 ? _land_reason(app) : nothing; land = app.info === nothing ? nothing : get(app.info, :land, nothing)
    reason = r === nothing ? nothing : _reason_decode(Raster.class_at(r, lon, lat), land === nothing ? nothing : get(land, :reasons, nothing))
    (; source = app.id, class = c, name = get(LAND_CLASS_NAMES, c, "class $c"), reason = reason)
end
"The source whose forest-land classes a land tile is read from: the one named, else the first (by id) that has them; nothing where none has."
function _land_app(id)
    isempty(id) || return (a = get(APPS, id, nothing); a === nothing || a.land === nothing ? nothing : a)
    for k in sort(collect(keys(APPS))); APPS[k].land === nothing || return APPS[k]; end
    nothing
end
# Possible forest land (2026-12-21): converted ground that the rule keeps out
# of forest land while the sources do not settle it, as a layer of its own with the colours of its explanations: 9 a recent forest loss under a pasture
# type (potential forest), 10 cleared long ago with no trees since, 4 a farm type that holds trees (orchard, tree farm, trees in pasture). A tree farm
# planted on ground that never read as forest is class 0 and has no explanation: this layer does not mark it. The page's POSSIBLE holds the same numbers.
const POSSIBLE_REASONS = (0x04, 0x09, 0x0a)
_possible_image(codes::AbstractMatrix{UInt8}) = (clear = Color.RGBA{Color.N0f8}(0, 0, 0, 0); map(c -> (c != 0xff && (c & 0x0f) in POSSIBLE_REASONS) ? REASON_RGBA[c & 0x0f] : clear, codes))
_land_image(cls::AbstractMatrix{UInt8}, kind::AbstractString) = (k = LAND_TILE_KINDS[kind]; clear = Color.RGBA{Color.N0f8}(0, 0, 0, 0); map(c -> c == k[1] ? k[2] : clear, cls))
function _land_tile(app::App, z::Int, x::Int, y::Int, kind::AbstractString="bare")
    if kind == "change"                                                      # the proposed rule changes, where the source holds them
        ch = _land_change(app); ch === nothing && return HTTP.Response(204)
        return HTTP.Response(200, ["Content-Type" => "image/png", "Cache-Control" => "no-cache"]; body = _png_bytes(_change_image(Raster.warp_classes(ch, z, x, y))))
    end
    if kind == "possible"                                                       # possible forest land, where the source holds the explanations
        f = _land_reason(app); f === nothing && return HTTP.Response(204)
        return HTTP.Response(200, ["Content-Type" => "image/png", "Cache-Control" => "public, max-age=86400"]; body = _png_bytes(_possible_image(Raster.warp_classes(f, z, x, y))))
    end
    r = kind == "converted" ? _land_reason(app) : nothing                    # with explanations on file: converted ground coloured by its explanation
    r === nothing || return HTTP.Response(200, ["Content-Type" => "image/png", "Cache-Control" => "public, max-age=86400"]; body = _png_bytes(_reason_image(Raster.warp_classes(r, z, x, y))))
    HTTP.Response(200, ["Content-Type" => "image/png", "Cache-Control" => "public, max-age=86400"]; body = _png_bytes(_land_image(Raster.warp_classes(app.land, z, x, y), kind)))
end
_pan_only(app::App, is_pan) = ((app.cohorts === nothing && app.units === nothing) || is_pan) || error("the vegetation source \"$(app.id)\" holds stand tables, not FIA plots: it runs on the Pan engines only (select a Pan engine)")
const PUBLIC = normpath(joinpath(@__DIR__, "..", "public"))

# raster geographic bounds (EPSG:4326) for map fit — CONUS Albers extent corners
const CONUS_BOUNDS_4326 = (west = -127.9, south = 22.7, east = -65.3, north = 51.6)

# Extension points: data sources and simulation engines. Today one of each is
# implemented; the UI presents them as selectable so more can be added later.
const SOURCES = [
    (; id = "treemap2022", name = "TreeMap 2022 CONUS", detail = "USFS · 30 m · circa 2022",
       active = true)]
const ENGINES = [
    (; id = "fvsjl", name = "FVSjl", detail = "Forest Vegetation Simulator (Julia port)",
       active = true)]

_png_bytes(img) = (io = IOBuffer(); PNGFiles.save(io, img); take!(io))

function _cmap_name(cm)
    cm === Color.GREENS  && return "greens"
    cm === Color.MAGMA   && return "magma"
    return "viridis"
end

function _tile_handler(attr::String, z::Int, x::Int, y::Int)
    app = _app()
    spec = get(ATTRS, attr, ATTRS[DEFAULT_ATTR])
    tmids = Raster.warp_tile(app.rasterctx, z, x, y; size = 256)
    valfn = attr_valfn(app, attr)
    img = Color.colorize(tmids, valfn, spec.cmap, spec.lo, spec.hi)
    HTTP.Response(200, ["Content-Type" => "image/png",
                        "Cache-Control" => "public, max-age=86400"];
                  body = _png_bytes(img))
end

"The AOI summary of a source of micro-stand statistics: the micro-stands' tables, weighted by their pixels (one pass over the draws)."
function _aoi_units(app::App, geom5070, counts)
    u = app.units; ids = [(Int(tm), px) for (tm, px) in counts if 1 <= tm <= u.n]; W = zeros(u.nb); lk = ReentrantLock()
    nbare = get(counts, UInt32(0), 0); npx = sum(last, ids; init = 0) + nbare        # number 0: bare forest land, counted in the area, no trees
    Threads.@threads for t in ids                             # (no name of this function's own scope inside the loop: it would be shared by the threads)
        local wt = Units.weights(u, t[1]); lock(() -> (W .+= (t[2] * Aggregate.ACRES_PER_PIXEL) .* wt), lk)       # acres of the AOI on each draw
    end
    S, B, _, _ = Units.table(u, W); acc = Dict{Tuple{String,Int},NTuple{2,Float64}}()
    for s in 1:u.ns
        S[s] > 0 || continue
        key = (u.sym[s], 1 + 2 * ((s - 1) % u.ncls)); c, b = get(acc, key, (0.0, 0.0)); acc[key] = (c + S[s], b + B[s])
    end
    bysym = Dict{String,Float64}(); for ((sy, _), v) in acc; bysym[sy] = get(bysym, sy, 0.0) + v[2]; end
    code = Dict(sy => i for (i, sy) in enumerate(sort(collect(keys(bysym)); by = sy -> (-bysym[sy], sy))))     # no FIA species code for a slot's symbol: its rank by basal area
    keys_ = sort(collect(keys(acc)); by = k -> (code[k[1]], k[2]))
    cells = [(; spcd = code[k[1]], symbol = k[1], common = k[1], dbh_lo = k[2], count = round(acc[k][1]; digits = 2), ba = round(acc[k][2]; digits = 2)) for k in keys_]
    west, south, east, north = Aoi.bbox4326(geom5070)
    (; nplots = length(ids), npixels = npx, bbox = (; west, south, east, north), geometry = JSON3.read(Aoi.geojson4326(geom5070)),
       acres = round(npx * Aggregate.ACRES_PER_PIXEL; digits = 1), bare_acres = round(nbare * Aggregate.ACRES_PER_PIXEL; digits = 1), ba_total = round(sum(B); digits = 1), tpa_expanded = round(sum(S); digits = 0),
       carbon_l = 0.0, carbon_d = 0.0, carbon_dwn = 0.0, drybio_l = 0.0, volcfnet_l = 0.0, cells = cells,
       note = "statistics of the stand embedding: basal area and stems by species and 2-inch class; no carbon, biomass or volume in this source" *
              (nbare > 0 ? "; bare forest land (cleared in the last years) holds no trees and counts in the area" : ""))
end

function _aoi_response(geom5070)
    app = _app()
    counts = Raster.aoi_tally(app.rasterctx, geom5070)
    app.units === nothing || return _aoi_units(app, geom5070, counts)
    agg = Aggregate.aggregate_aoi(counts, app.tt, app.st)
    cells = [(; spcd = c.spcd,
                symbol = get(agg.species_symbol, c.spcd, ""),
                common = get(agg.species_name, c.spcd, ""),
                dbh_lo = c.dbh_lo,
                count = round(c.count; digits = 2),
                ba = round(c.ba; digits = 2)) for c in agg.cells]
    w, s, e, n = Aoi.bbox4326(geom5070)
    (; nplots = agg.nplots, npixels = agg.npixels,
       bbox = (; west = w, south = s, east = e, north = n),
       geometry = JSON3.read(Aoi.geojson4326(geom5070)),  # 4326 GeoJSON for the map

       acres = round(agg.acres; digits = 1),
       ba_total = round(agg.ba_total; digits = 1),
       tpa_expanded = round(agg.tpa_expanded; digits = 0),
       carbon_l = round(agg.carbon_l; digits = 1),
       carbon_d = round(agg.carbon_d; digits = 1),
       carbon_dwn = round(agg.carbon_dwn; digits = 1),
       drybio_l = round(agg.drybio_l; digits = 1),
       volcfnet_l = round(agg.volcfnet_l; digits = 0),
       cells = cells)
end

# --- Phase 2: run FVSjl on the AOI's plots under a management plan -----------
const MAX_SIM_PLOTS = 200          # cap for a responsive synchronous request
# PPE harmonises every stand onto one inventory year so the budget's cycles line up across plots
# (FiaSim.simulate_landscape rewrites INV_YEAR in a policy-specific DB copy).
const _PPE_YEAR = 2020
const HA_PER_ACRE = 0.404685642

# the projected layer of the last simulation: tm_id => per-cycle metrics (source for the
# cached AOI images rendered below)
const SIM_LAYER = Ref{Dict{UInt32,Vector{FiaSim.CycleMetrics}}}(Dict{UInt32,Vector{FiaSim.CycleMetrics}}())
# map-colorable per-area sim metrics: name => (field, lo, hi, colormap). lo/hi are CONUS
# fallbacks; the actual domain is auto-scaled per simulation (SIM_DOMAINS) so a pixel's
# change across cycles spans a visible color range.
const SIM_METRICS = Dict(
    "carbon" => (:carbon_live_ag, 0.0, 80.0,  Color.GREENS),   # t C/ha live aboveground
    "ba"     => (:ba,             0.0, 250.0, Color.VIRIDIS),  # ft²/ac
    "volume" => (:tcuft,          0.0, 8000.0, Color.VIRIDIS)) # ft³/ac standing
const SIM_DOMAINS = Ref{Dict{String,Tuple{Float64,Float64}}}(Dict{String,Tuple{Float64,Float64}}())
# the last simulation's AOI polygon in EPSG:3857 (tile CRS) — clips the rendered image to
# the polygon, since a plot's tm_id recurs on many pixels nationwide (imputation).
const SIM_AOI = Ref{Any}(nothing)
# Pre-rendered, cached AOI raster images: (metric, cycle) => PNG bytes. The whole AOI is
# warped + masked ONCE per simulation, then colorized per (metric, cycle) and cached, so
# the time slider just swaps a ready image (an /simimage lookup) with no recompute.
# Per-token cache: token => ((metric,cycle) => PNG bytes). Each simulation (each SCENARIO)
# gets a fresh token so multiple scenarios' rasters coexist; an LRU cap bounds memory.
const SIM_IMAGES = Ref{Dict{Int,Dict{Tuple{String,Int},Vector{UInt8}}}}(Dict{Int,Dict{Tuple{String,Int},Vector{UInt8}}}())
const SIM_IMG_ORDER = Ref{Vector{Int}}(Int[])   # token insertion order for LRU eviction
const SIM_IMG_LOCK = ReentrantLock()
const SIM_IMG_MAXTOKENS = 12                     # keep the last N scenarios' raster sets
const SIM_IMG_META = Ref{Any}(nothing)      # corners (lon/lat) + size + metrics for the frontend
const SIM_TOKEN = Threads.Atomic{Int}(0)    # bumps per simulation → fresh immutable image URLs
const SIM_IMG_MAXPX = 1200                   # cap the longer image side (bounds memory)

"Store a scenario's rendered images under `tok`, evicting the oldest token past the cap."
function _cache_sim_images!(tok::Int, images::Dict{Tuple{String,Int},Vector{UInt8}})
    lock(SIM_IMG_LOCK) do
        SIM_IMAGES[][tok] = images
        push!(SIM_IMG_ORDER[], tok)
        while length(SIM_IMG_ORDER[]) > SIM_IMG_MAXTOKENS
            old = popfirst!(SIM_IMG_ORDER[])
            delete!(SIM_IMAGES[], old)
        end
    end
end

"EPSG:3857 meters -> (lon, lat) degrees."
function _merc_to_lonlat(x::Float64, y::Float64)
    lon = x / Raster.WEBMERC_HALF * 180.0
    lat = rad2deg(2 * atan(exp(y / 6_378_137.0)) - pi / 2)
    (lon, lat)
end

"""
Render the AOI into one cached PNG per (metric, cycle) and return the frontend metadata
(image corners in lon/lat, pixel size, the metrics that have data, and a fresh token).
The tm_id grid + AOI mask are computed ONCE; each (metric, cycle) is just a colorize.
"""
function _render_sim_images(geom3857, layer, doms, ncyc)
    env = ArchGDAL.envelope(geom3857)                 # 3857 meters: MinX,MaxX,MinY,MaxY
    xmin, xmax, ymin, ymax = env.MinX, env.MaxX, env.MinY, env.MaxY
    wm = max(xmax - xmin, 1.0); hm = max(ymax - ymin, 1.0)
    longer = max(wm, hm)
    # ~30 m native, capped; keep aspect ratio so the overlay isn't distorted
    L = clamp(round(Int, longer / 30), 128, SIM_IMG_MAXPX)
    w = max(1, round(Int, wm / longer * L)); h = max(1, round(Int, hm / longer * L))

    tmids = Raster.warp_extent(_app().rasterctx, xmin, ymin, xmax, ymax, w, h)   # [row,col]
    mask = Raster.extent_mask(geom3857, xmin, ymin, xmax, ymax, w, h)
    @inbounds for i in eachindex(tmids)
        mask[i] == 0x00 && (tmids[i] = Raster.NODATA)
    end

    images = Dict{Tuple{String,Int},Vector{UInt8}}()
    for (mname, spec) in SIM_METRICS
        haskey(doms, mname) || continue               # skip metrics with no data (all-NaN)
        field, lo0, hi0, cmap = spec
        lo, hi = doms[mname]
        for c in 0:(ncyc - 1)
            valfn = tm -> begin
                v = get(layer, tm, nothing)
                (v === nothing || c + 1 > length(v)) && return NaN
                Float64(getfield(v[c + 1], field))
            end
            img = Color.colorize(tmids, valfn, cmap, lo, hi)
            images[(mname, c)] = _png_bytes(img)
        end
    end
    tok = Threads.atomic_add!(SIM_TOKEN, 1) + 1
    _cache_sim_images!(tok, images)          # per-token store (multi-scenario) + LRU cap
    # MapLibre image-source corners: TL, TR, BR, BL in [lon,lat]
    tl = _merc_to_lonlat(xmin, ymax); tr = _merc_to_lonlat(xmax, ymax)
    br = _merc_to_lonlat(xmax, ymin); bl = _merc_to_lonlat(xmin, ymin)
    meta = (; token = tok, width = w, height = h,
            corners = [collect(tl), collect(tr), collect(br), collect(bl)],
            metrics = [m for m in keys(SIM_METRICS) if haskey(doms, m)])
    SIM_IMG_META[] = meta
    meta
end

"AOI geometry (5070) -> (Dict{PLT_CN=>acres}, Dict{tm_id=>PLT_CN}), capped to largest plots."
function _resolve_plots(geom5070)
    app = _app()
    counts = Raster.aoi_tally(app.rasterctx, geom5070)      # tm_id => pixels
    acres = Dict{String,Float64}()
    tm2cn = Dict{UInt32,String}()
    for (tm, px) in counts
        if app.units !== nothing                               # a micro-stand is its own unit of simulation
            (0 <= tm <= app.units.n) || continue                # 0: bare forest land, one unit without trees
            cn = "aes:$(Int(tm))"; tm2cn[tm] = cn; acres[cn] = get(acres, cn, 0.0) + px * Aggregate.ACRES_PER_PIXEL; continue
        end
        rec = VAT.stand(app.st, tm)
        rec === nothing && continue
        cn = _cn(app, rec)
        tm2cn[tm] = cn
        acres[cn] = get(acres, cn, 0.0) + px * Aggregate.ACRES_PER_PIXEL
    end
    acres, tm2cn
end

"""
Per-stand engine notes (stands mode, one Pan run per stand) → one summary line per kind of note, plus the per-stand lines as `details`.
The donor note ("k plots (p % of the area) have no curated FIA cohorts …") becomes one area-weighted line over the selected stands.
"""
function _summarise_stand_notes!(warnings, details, notes, nstands, total_acres)
    isempty(notes) && return
    donor_re = r"^(\d+) plots \(([\d.]+) % of the area\) have no curated FIA cohorts"
    donor_st = Set{Any}(); donor_plots = 0; donor_acres = 0.0; other = Dict{String,Vector{Any}}()
    for (sid, acres, x) in notes
        push!(details, "stand $(sid): " * x)
        m = match(donor_re, x)
        if m !== nothing
            push!(donor_st, sid); donor_plots += parse(Int, m[1]); donor_acres += acres * parse(Float64, m[2]) / 100
        else
            key = replace(x, r"[\d.]+" => "#"); push!(get!(other, key, Any[]), (sid, x))
        end
    end
    if !isempty(donor_st)
        push!(warnings, "$(length(donor_st)) of $(nstands) stands include FIA plots without curated cohorts (mostly pre-2008 visits; $(donor_plots) plot-uses, " *
                        "$(round(100 * donor_acres / max(total_acres, 1e-9); digits=1)) % of the selected area): their vegetation comes from TreeMap donor plots of the same forest type")
    end
    for (_, v) in other
        push!(warnings, length(v) == 1 ? "stand $(v[1][1]): $(v[1][2])" : "$(length(v)) stands: $(v[1][2]) (see details)")
    end
    nothing
end

# ---- the owner class of a piece of ground, from the Forest Service's ownership maps on the vegetation map's grid (standmap g36_ownership.py):
# owner_class.tif = the map of about 2022 with 9 timber investment (corporate there, a TIMO's or a REIT's on the map of about 2017); without that
# file the map of 2022 alone is read (no timber-investment class) ----
_owner_tif_setting() = get(ENV, "FE_OWNER_TIF") do
    d = joinpath(get(ENV, "WORKSPACE", normpath(joinpath(@__DIR__, "..", "..", "..", ".."))), "standmap", "data", "derived")
    isfile(joinpath(d, "owner_class.tif")) ? joinpath(d, "owner_class.tif") : joinpath(d, "owner_2022.tif")
end
const OWNER_TIF = Ref(_owner_tif_setting())
const OWNER_CLASS = Dict{UInt32,String}(0 => "unknown forest", 3 => "family", 4 => "corporate", 5 => "tribal", 6 => "federal", 7 => "state and local", 8 => "state and local",
                                        9 => "timber investment")   # 1 non-forest, 2 water, 255 no data: not counted

# ---- the site productivity class of the ground (standmap G62): band 1 of site_class_2022.tif is the class for the engines (1 to 7; 0 where the map
# has no stand). Without the file the engine votes among the nearest inventory plots, as before ----
_site_tif_setting() = get(ENV, "FE_SITE_TIF") do
    joinpath(get(ENV, "WORKSPACE", normpath(joinpath(@__DIR__, "..", "..", "..", ".."))), "standmap", "data", "derived", "site_class_2022.tif")
end
const SITE_TIF = Ref(_site_tif_setting())

"A polygon's site class: the class of most of its pixels on the map's site raster (a tie: the better class, the lower number); nothing where the raster is not on this server or holds no stand there."
function _map_site(geom5070)
    isfile(SITE_TIF[]) || return nothing
    n = Dict{Int,Int}()
    for (v, c) in Raster.aoi_tally(Raster.RasterCtx(SITE_TIF[]), geom5070)
        1 <= v <= 7 && (n[Int(v)] = get(n, Int(v), 0) + c)
    end
    isempty(n) && return nothing
    best = maximum(values(n)); minimum(k for (k, c) in n if c == best)
end

"The plan asks for the owner class of the ground itself: a harvest generator (the prescriptions or the survival model) with owner \"map\"."
_wants_owner_map(raw_plan) = raw_plan !== nothing && any(a -> get(a, "kind", "") in ("rx_harvest", "bau_harvest") && get(a, "owner", "") == "map", get(raw_plan, "actions", Any[]))

"A polygon's owner class: the class of most of its forest pixels on the ownership map (a tie: the first by name); \"unknown\" where the map has no forest."
function _map_owner(geom5070)
    isfile(OWNER_TIF[]) || error("the ownership map is not on this server ($(OWNER_TIF[]); FE_OWNER_TIF names another). Choose an owner in the harvest generator instead.")
    n = Dict{String,Int}()
    for (v, c) in Raster.aoi_tally(Raster.RasterCtx(OWNER_TIF[]), geom5070)
        k = get(OWNER_CLASS, v, nothing); k === nothing && continue
        n[k] = get(n, k, 0) + c
    end
    isempty(n) && return "unknown"
    best = maximum(values(n)); sort!([k for (k, c) in n if c == best])[1]
end

_eco_l4_setting() = get(ENV, "ECO_L4_SHP", joinpath(get(ENV, "WORKSPACE", normpath(joinpath(@__DIR__, "..", "..", "..", ".."))), "EPA_ECOREGIONS", "us_eco_l4", "us_eco_l4_no_st.shp"))
const ECO_L4_SHP = Ref(_eco_l4_setting())

"EPA L4 id (NA_L3CODE.US_L4CODE) of the polygon containing a point (EPSG:5070 metres); \"\" if none or the shapefile is missing."
function _l4_at(x::Float64, y::Float64)
    p = ECO_L4_SHP[]; isfile(p) || return ""
    ArchGDAL.read(p) do ds
        lyr = ArchGDAL.getlayer(ds, 0); ArchGDAL.setspatialfilter!(lyr, x - 1, y - 1, x + 1, y + 1)
        pt = ArchGDAL.createpoint(x, y)
        for f in lyr
            ArchGDAL.contains(ArchGDAL.getgeom(f), pt) && return string(ArchGDAL.getfield(f, "NA_L3CODE"), ".", ArchGDAL.getfield(f, "US_L4CODE"))
        end
        ""
    end
end

# generative stand cohorts, all areas merged, re-read when a file changes. Two sources, one layout:
#   "generative"     public/stands/<area>_cohorts.json      (standmap g07_fe_attach.py)
#   "generative-ae"  public/stands/<area>_cohorts.ae.json   (standmap g29_fe_source.py: the AlphaEarth-anchored vegetation map)
const _GEN_SUFFIX = Dict("generative" => "_cohorts.json", "generative-ae" => "_cohorts.ae.json")
const _GEN_COHORTS = Dict{String,Any}()
function _gen_cohorts(kind::AbstractString = "generative")
    dir = joinpath(PUBLIC, "stands"); fs = isdir(dir) ? filter(f -> endswith(f, _GEN_SUFFIX[kind]), readdir(dir; join = true)) : String[]
    stamp = Dict(f => mtime(f) for f in fs); have = get(_GEN_COHORTS, kind, nothing)
    have !== nothing && stamp == have[1] && return have[2]
    d = Dict{Int,Any}()
    for f in fs
        j = JSON3.read(read(f, String))
        for (k, v) in pairs(j.stands); d[parse(Int, String(k))] = v; end
    end
    _GEN_COHORTS[kind] = (stamp, d); d
end

# ---- the stands of a county (standmap g37_county_layers.py; stands of all of a region, county by county: standmap DECISIONS G56). One layer and
# one cohorts file a county in a folder beside the server's own files, read when asked for: <GEOID>.geojson, <GEOID>_cohorts.ae.json, index.json.
# A county's stand has the id GEOID x 1,000,000 + its number in the county; the stands of the areas in public/stands have smaller ids.
_county_stands_setting() = get(ENV, "FE_COUNTY_STANDS") do
    joinpath(get(ENV, "WORKSPACE", normpath(joinpath(@__DIR__, "..", "..", "..", ".."))), "standmap", "data", "fe_stands")
end
const COUNTY_STANDS_DIR = Ref(_county_stands_setting())
"The environment's settings as they are now (see `_treemap_tables_setting`); a folder of county stands that is named and is not there is said, not passed over."
# The Explorer's version (docs/USABILITY.md F): ONE place, public/version.json, which both forms of the page read; Project.toml carries the same
# number (test/version.js). Read at every start, said in the first line of the log, in /api/meta and /api/health.
const EXPLORER_VERSION = Ref("unknown")
_explorer_version() = try
    j = JSON3.read(read(joinpath(PUBLIC, "version.json"), String)); String(j.version)
catch
    "unknown"
end
function _read_settings!()
    EXPLORER_VERSION[] = _explorer_version(); @info "Forest Explorer $(EXPLORER_VERSION[])"
    TREEMAP_TABLES[] = _treemap_tables_setting(); OWNER_TIF[] = _owner_tif_setting(); SITE_TIF[] = _site_tif_setting(); ECO_L4_SHP[] = _eco_l4_setting(); COUNTY_STANDS_DIR[] = _county_stands_setting()
    haskey(ENV, "FE_COUNTY_STANDS") && !isdir(COUNTY_STANDS_DIR[]) && @warn "FE_COUNTY_STANDS names a folder that is not there: no county stands will show (give the whole path)" folder = COUNTY_STANDS_DIR[]
    nothing
end
const COUNTY_ID_STEP = 1_000_000
const COUNTY_KEEP = 4                                   # counties whose cohorts are kept in memory (the last ones asked for)
const _COUNTY_COHORTS = Dict{Int,Any}()                 # GEOID => (the file's time, stand id => rows, stand id => the stand's record)
const _COUNTY_ORDER = Int[]
const _COUNTY_LOCK = ReentrantLock()
function _county_cohorts(geoid::Int)
    f = joinpath(COUNTY_STANDS_DIR[], lpad(geoid, 5, '0') * "_cohorts.ae.json"); isfile(f) || return nothing
    lock(_COUNTY_LOCK) do
        have = get(_COUNTY_COHORTS, geoid, nothing); m = mtime(f)
        have !== nothing && have[1] == m && return have
        j = JSON3.read(read(f, String)); d = Dict{Int,Any}(); rec = Dict{Int,Any}()
        for (k, v) in pairs(j.stands); d[parse(Int, String(k))] = v; end
        for (k, v) in pairs(get(j, :records, (;))); rec[parse(Int, String(k))] = v; end          # a stand's record (standmap G57): its age, given to the engines
        filter!(!=(geoid), _COUNTY_ORDER); push!(_COUNTY_ORDER, geoid)
        while length(_COUNTY_ORDER) > COUNTY_KEEP; delete!(_COUNTY_COHORTS, popfirst!(_COUNTY_ORDER)); end
        _COUNTY_COHORTS[geoid] = (m, d, rec)
    end
end
"The cohorts of a stand of the delineated-stands sources: a county's stand (AlphaEarth-anchored map only) from its county's file, any other from the merged areas."
function _gen_rows(kind::AbstractString, id::Int)
    (id >= COUNTY_ID_STEP && kind == "generative-ae") || return get(_gen_cohorts(kind), id, nothing)
    c = _county_cohorts(id ÷ COUNTY_ID_STEP); c === nothing ? nothing : get(c[2], id, nothing)
end
"A number of the record of a county's stand, from its county's file (nothing where the file has none): `:age`, the stand age in years, which the harvest generators read in place of the mean age of the stand's trees; `:planted_chance`, the stand's chance of being planted, from which a run draws its origin (standmap G57)."
function _gen_record(kind::AbstractString, id::Int, field::Symbol)
    (id >= COUNTY_ID_STEP && kind == "generative-ae") || return nothing
    c = _county_cohorts(id ÷ COUNTY_ID_STEP); r = c === nothing ? nothing : get(c[3], id, nothing)
    a = r === nothing ? nothing : get(r, field, nothing); a === nothing ? nothing : Float64(a)
end
_gen_age(kind::AbstractString, id::Int) = _gen_record(kind, id, :age)
"A file of the counties' stands as a response: index.json (none there: no county) or <GEOID>.geojson; anything else is not found."
function _county_stands_file(file::AbstractString)
    name = String(first(split(file, '?'))); hdr = ["Content-Type" => "application/json", "Cache-Control" => "no-cache"]
    if name == "index.json"
        f = joinpath(COUNTY_STANDS_DIR[], "index.json")
        return HTTP.Response(200, hdr; body = isfile(f) ? read(f) : Vector{UInt8}("{\"id_step\":$(COUNTY_ID_STEP),\"counties\":[]}"))
    end
    if name in ("counties_overview.geojson", "stand_tiles.json", "counties_outline.geojson")    # the tiled layer's small files and the county outlines of the map tools (standmap g41_stand_tiles.py, G59)
        f = joinpath(COUNTY_STANDS_DIR[], name)
        return isfile(f) ? HTTP.Response(200, hdr; body = read(f)) : HTTP.Response(404, hdr; body = JSON3.write((; error = "no tiled stands layer")))
    end
    m = match(r"^(\d{5})\.geojson$", name); f = m === nothing ? "" : joinpath(COUNTY_STANDS_DIR[], name)
    (m === nothing || !isfile(f)) && return HTTP.Response(404, hdr; body = JSON3.write((; error = "no stands layer for this county")))
    HTTP.Response(200, hdr; body = read(f))
end

const TILES_MAX_RANGE = 32 * 1024 * 1024                # the most bytes one request of the tiled layer may ask for
"""The stands of every county as one tiled file (standmap G59, `stands.pmtiles` in the counties' folder): the bytes of ONE range
(`Range: bytes=a-b` or `bytes=a-`), read from the file at that place. The file is never read whole: a request without a range is refused (400),
a range that starts past the end, is malformed, is a suffix or a list, or is longer than `TILES_MAX_RANGE` is 416. The page's reader (pmtiles.js)
asks for the header, then the directory, then the tiles in view, each as one range."""
function _county_tiles_range(range::AbstractString)
    f = joinpath(COUNTY_STANDS_DIR[], "stands.pmtiles"); js = ["Content-Type" => "application/json", "Cache-Control" => "no-cache"]
    isfile(f) || return HTTP.Response(404, js; body = JSON3.write((; error = "no tiled stands layer")))
    n = filesize(f); tag = "\"$(n)-$(round(Int, mtime(f)))\""
    isempty(strip(range)) && return HTTP.Response(400, js; body = JSON3.write((; error = "the tiled stands are read by byte range only (Range: bytes=a-b)", bytes = n)))
    m = match(r"^bytes=(\d{1,18})-(\d{0,18})$", strip(range)); no() = HTTP.Response(416, ["Content-Range" => "bytes */$(n)", "Cache-Control" => "no-cache"])
    m === nothing && return no()
    a = parse(Int, m.captures[1]); b = isempty(m.captures[2]) ? n - 1 : min(parse(Int, m.captures[2]), n - 1)
    (a >= n || b < a || b - a + 1 > TILES_MAX_RANGE) && return no()
    buf = open(f) do io; seek(io, a); read(io, b - a + 1); end
    HTTP.Response(206, ["Content-Type" => "application/octet-stream", "Content-Range" => "bytes $(a)-$(b)/$(n)", "Accept-Ranges" => "bytes", "ETag" => tag, "Cache-Control" => "no-cache"]; body = buf)
end

"""A generative stand as one Pan plot: cn "stand:<id>", acres of the polygon, location = EPA L4 + lon/lat of its centroid, cohorts = the stand's
generative cohorts (sym, age, trees per forested ha, QMD cm, height m, crown ratio; 2025). No TreeMap lookup."""
function _gen_stand(id::Int, geom5070, kind::AbstractString = "generative")
    cn = "stand:$(id)"; c = ArchGDAL.centroid(geom5070); x, y = ArchGDAL.getx(c, 0), ArchGDAL.gety(c, 0)
    src = ArchGDAL.importEPSG(5070); dst = ArchGDAL.importEPSG(4326)
    ArchGDAL.GDAL.osrsetaxismappingstrategy(dst.ptr, ArchGDAL.GDAL.OAMS_TRADITIONAL_GIS_ORDER)
    p = ArchGDAL.createpoint(x, y); ArchGDAL.createcoordtrans(ct -> ArchGDAL.transform!(p, ct), src, dst)
    rows = _gen_rows(kind, id)
    coh = rows === nothing ? nothing : [Dict("sym" => String(r[1]), "age" => Float64(r[2]), "tph" => Float64(r[3]), "qmd_cm" => Float64(r[4]),
                                             "ht_m" => Float64(r[5]), "cr" => Float64(r[6])) for r in rows]
    (; cn, acres = ArchGDAL.geomarea(geom5070) / 4046.8564224, site = (l4 = _l4_at(x, y), lon = ArchGDAL.getx(p, 0), lat = ArchGDAL.gety(p, 0), site_class = _map_site(geom5070)), cohorts = coh, stand_age = _gen_age(kind, id), planted_chance = _gen_record(kind, id, :planted_chance))
end

"Location of each plot inside the AOI (majority EPA L4 of its pixels + their centroid, lon/lat) — Pan's site, see Raster.aoi_sites — and the area's site class from the map's site raster (`_map_site`; nothing without it)."
function _plot_sites(geom5070, tm2cn)
    app = _app()
    sites = try
        Raster.aoi_sites(app.rasterctx, geom5070, ECO_L4_SHP[])
    catch e
        @warn "AOI site lookup failed; Pan falls back to the FIA plots' own locations" exception = e
        return Dict{String,Any}()
    end
    sc = try _map_site(geom5070) catch e; @warn "site class lookup failed; Pan votes among nearby plots" exception = e; nothing end      # one class for the area's plots: the class of most of its ground
    acc = Dict{String,Any}()          # cn => (l4 counts, sx, sy, n) over its TM_IDs
    for (tm, s) in sites
        cn = get(tm2cn, tm, nothing); cn === nothing && continue
        d, sx, sy, n = get(acc, cn, (Dict{String,Int}(), 0.0, 0.0, 0))
        isempty(s.l4) || (d[s.l4] = get(d, s.l4, 0) + s.n)
        acc[cn] = (d, sx + s.x * s.n, sy + s.y * s.n, n + s.n)
    end
    out = Dict{String,Any}()
    src = ArchGDAL.importEPSG(5070); dst = ArchGDAL.importEPSG(4326)
    ArchGDAL.GDAL.osrsetaxismappingstrategy(dst.ptr, ArchGDAL.GDAL.OAMS_TRADITIONAL_GIS_ORDER)
    ArchGDAL.createcoordtrans(src, dst) do ct
        for (cn, (d, sx, sy, n)) in acc
            p = ArchGDAL.createpoint(sx / n, sy / n); ArchGDAL.transform!(p, ct)
            out[cn] = (l4 = isempty(d) ? "" : first(argmax(last, collect(d))), lon = ArchGDAL.getx(p, 0), lat = ArchGDAL.gety(p, 0), site_class = sc)
        end
    end
    out
end

function _parse_plan(o)
    acts = FiaSim.PlanAction[]
    for a in get(o, :actions, ())
        kind = String(a.kind)
        if kind == "thin"
            push!(acts, FiaSim.PlanAction(; kind = "thin", cycle = Int(get(a, :cycle, 1)),
                metric = String(get(a, :metric, "BA")), target = Float64(get(a, :target, 0)),
                direction = String(get(a, :direction, "below")),
                species = String(get(a, :species, "")),
                dbh_lo = Float64(get(a, :dbh_lo, 0)), dbh_hi = Float64(get(a, :dbh_hi, 999)),
                mode = String(get(a, :mode, "rule")),
                target_expr   = String(get(a, :target_expr, "1000")),
                priority_expr = String(get(a, :priority_expr, "BBA")),
                credit_expr   = String(get(a, :credit_expr, "BBA"))))
        elseif kind == "plant"
            push!(acts, FiaSim.PlanAction(; kind = "plant", cycle = Int(get(a, :cycle, 1)),
                species = String(a.species), tpa = Float64(a.tpa),
                survival = Float64(get(a, :survival, 100))))
        end
    end
    FiaSim.ManagementPlan(; name = String(get(o, :name, "plan")),
        cycles = Int(get(o, :cycles, 10)), period = Int(get(o, :period, 10)), actions = acts)
end

function _parse_policy(o)
    FiaSim.LandscapePolicy(;
        common_year   = Int(get(o, :common_year, 2020)),
        target_expr   = String(get(o, :target_expr, "1000")),
        priority_expr = String(get(o, :priority_expr, "BBA")),
        credit_expr   = String(get(o, :credit_expr, "BBA")),
        cycles        = Int(get(o, :cycles, 3)),
        period        = Int(get(o, :period, 10)),
        mslabel       = String(get(o, :mslabel, "ALL")))
end

"PPE cross-stand harvest budget over the AOI's plots (dominant variant)."
function _landscape_response(geom5070, pol)
    app = _app()
    acres, _ = _resolve_plots(geom5070)
    cns = collect(keys(acres))
    isempty(cns) && return (; error = "no plots resolved in the AOI")
    capped = length(cns) > MAX_SIM_PLOTS
    if capped
        cns = sort(cns; by = cn -> -acres[cn])[1:MAX_SIM_PLOTS]
    end
    cache = get(ENV, "FE_CACHE_DIR", joinpath(app.datadir, "derived", "sim_cache"))   # FE_CACHE_DIR keeps runs out of the data dir
    r = FiaSim.simulate_landscape(cns, acres, pol; cache_dir = cache)
    (; variant = r.variant, nplots = r.nplots, nexcluded = r.nexcluded, capped = capped,
       master_years = r.master_years, cycles = r.cycles)
end

const MAX_STANDS = 100              # stands per simulation request (delineated-stands vegetation source)

"""
The vegetation of one polygon of a request simulated polygon by polygon: "treemap" (also written "source": read from the request's vegetation
source where the polygon lies on it: TreeMap pixels, or a statistics source's micro-stands) or a key of `_GEN_SUFFIX` (the stand's own cohorts,
looked up by its id). `default`: the request's own `vegetation`, for a polygon that names none.
"""
function _unit_vegetation(v, default::AbstractString = "treemap")
    k = v === nothing ? String(default) : String(v); k == "source" && (k = "treemap")
    (k == "treemap" || haskey(_GEN_SUFFIX, k)) || error("unknown vegetation \"$k\" of a polygon (treemap, source, $(join(sort(collect(keys(_GEN_SUFFIX))), ", ")))")
    k
end
"""
The polygons of a simulate request's `stands` -> `[(id, geometry5070, vegetation)]`: a delineated stand (its id) or a drawn / uploaded patch (the
page numbers those below zero), each with its own vegetation (`_unit_vegetation`). Ids must differ; own cohorts need a stand's id.
"""
function _stand_units(stands, default::AbstractString = "treemap")
    length(stands) in 1:MAX_STANDS || error("select 1–$(MAX_STANDS) stands (got $(length(stands)))")
    out = [(Int(st.id), Aoi.geom_from_geojson(JSON3.write(st.geometry)), _unit_vegetation(get(st, :vegetation, nothing), default)) for st in stands]
    allunique(first.(out)) || error("two polygons of the request have the same id")
    for (id, _, v) in out; (id < 0 && v != "treemap") && error("polygon $id is not a delineated stand: it has no cohorts of its own ($v)"); end
    out
end

"""
    _simulate_stands_response(stands, plan; engine, raw_plan, params_id, climate, vegetation)

The area of interest simulated POLYGON BY POLYGON: `stands` = `[(id, geometry5070)]` or `[(id, geometry5070, vegetation)]` (`_stand_units`: a
delineated stand or a drawn patch, each with its own vegetation; a pair takes the request's `vegetation`). A polygon with cohorts of its own
(`_GEN_SUFFIX`) is one plot, no raster read; any other is read from the request's vegetation source, as follows. For each stand
the existing AOI pipeline resolves its polygon to TreeMap pixels and FIA plots (`_resolve_plots`: plot acres = pixel
share × pixel area), so a stand's vegetation is the pixel-share-weighted composite of the plots of its pixels. Pan engines
are called once per stand (the site — majority L4 ecoregion and centroid of the stand's pixels — differs per stand); FVSjl
simulates the union of the plots once. Results are aggregated per stand and over all stands; no raster is rendered —
`stands[i].map` holds the per-cycle carbon / ba / volume (area-weighted means) the frontend uses to color the stand polygons.
Each stand is capped to its `MAX_SIM_PLOTS` largest plots.
"""
function _simulate_stands_response(stands, plan; engine::AbstractString = "fvs", raw_plan = nothing,
                                   params_id = nothing, climate = nothing, vegetation::AbstractString = "treemap", riparian = Set{Int}())
    app = _app()
    cache = get(ENV, "FE_CACHE_DIR", joinpath(app.datadir, "derived", "sim_cache"))
    is_pan = startswith(engine, "pan-")
    polys = [length(st) == 2 ? (st[1], st[2], _unit_vegetation(nothing, vegetation)) : (st[1], st[2], _unit_vegetation(st[3], vegetation)) for st in stands]
    anygen = any(u -> u[3] != "treemap", polys); all(u -> u[3] != "treemap", polys) || _pan_only(app, is_pan)
    anygen && !is_pan && error("generative stand vegetation runs on the Pan engines only (select a Pan engine)")
    gen_of = Dict{String,Any}()
    info = map(polys) do (id, g, veg)
        if veg != "treemap"                          # the stand's own generative cohorts: one plot per stand, no raster read
            s = _gen_stand(id, g, veg); gen_of[s.cn] = s
            return (; id, geom = g, gen = true, acres = Dict(s.cn => s.acres), tm2cn = Dict{Int,String}(), sim_cns = (isempty(s.site.l4) ? String[] : [s.cn]))
        end
        acres, tm2cn = _resolve_plots(g)
        cns = sort(collect(keys(acres)); by = cn -> -acres[cn])
        sim_cns = length(cns) > MAX_SIM_PLOTS ? cns[1:MAX_SIM_PLOTS] : cns
        (; id, geom = g, gen = false, acres, tm2cn, sim_cns)
    end
    warnings = String[]; details = String[]; stand_notes = Tuple{Any,Float64,String}[]; engine_info = nothing; ppe_out = nothing
    bau_logs = Any[]            # a business-as-usual harvest: what each stand's run cut
    by_map = is_pan && _wants_owner_map(raw_plan)      # harvest prescriptions: each stand's owner class from the ownership map
    res_for = Vector{Dict{String,FiaSim.PlotResult}}()
    nocut = [st for st in info if st.id in riparian]; plan_nocut = isempty(nocut) ? raw_plan : _no_cut_plan(raw_plan)
    plan_of(st) = st.id in riparian ? plan_nocut : raw_plan      # a riparian stand runs without the plan's cutting (G78)
    (!isempty(nocut) && _cuts(raw_plan)) && push!(warnings, is_pan ?
        "$(length(nocut)) of $(length(info)) stands are riparian ($(round(Int, sum(sum(values(st.acres); init = 0.0) for st in nocut))) acres): the plan's cutting was not applied to them" :
        "$(length(nocut)) of $(length(info)) stands are riparian, but FVSjl runs the stands as one and does not leave them out of the plan's cutting (the Pan engines do)")
    if is_pan
        FiaSim._PROG.units_total[] = length(info)                 # the page's progress ring: stands done, and the steps of the one under way
        for (k, st) in enumerate(info)
            FiaSim._PROG.units_done[] = k - 1
            if isempty(st.sim_cns)
                push!(res_for, Dict{String,FiaSim.PlotResult}()); continue
            end
            own = by_map ? _map_owner(st.geom) : nothing
            from = st.gen ? nothing : _source_start(app, engine, st.sim_cns)
            (from !== nothing && isempty(from.cns)) && (push!(res_for, Dict{String,FiaSim.PlotResult}()); push!(stand_notes, (st.id, sum(values(st.acres); init=0.0), something(from.note, "no plots"))); continue)
            r, w, ei, _, bl = st.gen ?
                PanEngine.pan_simulate(st.sim_cns, st.acres, plan_of(st), engine; params_id = params_id, climate = climate, stand = string(st.id), owner = own,
                                       sites = Dict(cn => gen_of[cn].site for cn in st.sim_cns),
                                       cohorts = Dict(cn => something(gen_of[cn].cohorts, Any[]) for cn in st.sim_cns),
                                       stand_age = Dict(cn => gen_of[cn].stand_age for cn in st.sim_cns if gen_of[cn].stand_age !== nothing),
                                       planted_chance = Dict(cn => gen_of[cn].planted_chance for cn in st.sim_cns if gen_of[cn].planted_chance !== nothing)) :
                PanEngine.pan_simulate(from.cns, st.acres, plan_of(st), engine; params_id = params_id, stand = string(st.id), owner = own, stand_age = from.stand_age, planted_chance = from.planted_chance,
                                       climate = climate, sites = _plot_sites(st.geom, st.tm2cn), cohorts = from.cohorts)
            from === nothing || (w = _start_notes(from, w))
            push!(res_for, r); engine_info = ei; push!(bau_logs, bl)
            for x in w                                  # engine-wide notes once, per-stand notes collected and summarised below
                if startswith(x, "Pan volumes"); x in warnings || push!(warnings, x)
                else push!(stand_notes, (st.id, sum(values(st.acres); init=0.0), x)); end
            end
        end
        FiaSim._PROG.units_done[] = length(info)
        _summarise_stand_notes!(warnings, details, stand_notes, length(info), sum(sum(values(st.acres); init=0.0) for st in info))
    else
        uacres = Dict{String,Float64}()
        for st in info, (cn, a) in st.acres; uacres[cn] = get(uacres, cn, 0.0) + a; end
        ucns = sort(collect(keys(uacres)); by = cn -> -uacres[cn])
        length(ucns) > MAX_SIM_PLOTS && (ucns = ucns[1:MAX_SIM_PLOTS]; push!(warnings, "FVSjl: the selected stands use more than $(MAX_SIM_PLOTS) distinct plots; the $(MAX_SIM_PLOTS) with the largest area were simulated"))
        plan_for, ppe_out = _ppe_setup(plan, ucns, uacres, cache)
        all = FiaSim.simulate_plots(ucns, plan; cache_dir = cache, plan_for = plan_for)
        for st in info
            push!(res_for, Dict{String,FiaSim.PlotResult}(cn => all[cn] for cn in st.sim_cns if haskey(all, cn)))
        end
    end
    # per stand and overall
    sid = Int[]; sums = Any[]; allunits = Tuple{FiaSim.PlotResult,Float64}[]
    nodata = Int[]
    for (st, res) in zip(info, res_for)
        units = [(v, st.acres[cn]) for (cn, v) in res]
        append!(allunits, units)
        isempty(units) && push!(nodata, st.id)
        ncyc, cycles, _ = _series(units, plan.period)
        mapv = Dict{String,Vector{Float64}}()
        wsum(f, i) = (num = 0.0; den = 0.0;
            for (v, a) in units
                i <= length(v.metrics) || continue
                x = Float64(f(v.metrics[i])); isnan(x) && continue
                num += x * a; den += a
            end; den > 0 ? num / den : NaN)
        for (mname, spec) in SIM_METRICS
            mapv[mname] = [wsum(m -> getfield(m, spec[1]), i) for i in 1:ncyc]
        end
        push!(sums, (; id = st.id, area_ac = round(sum(values(st.acres); init = 0.0); digits = 1), nplots = length(st.acres),
                       nplots_sim = length(res), cycles = cycles, map = mapv))
    end
    ncyc, cycles, dist = _series(allunits, plan.period)
    doms = Dict{String,Tuple{Float64,Float64}}()
    for (mname, _) in SIM_METRICS
        lo = Inf; hi = -Inf
        for st in sums, x in st.map[mname]
            isnan(x) && continue
            lo = min(lo, x); hi = max(hi, x)
        end
        isfinite(lo) && hi > lo && (doms[mname] = (floor(lo), ceil(hi)))
    end
    label(id) = id < 0 ? "patch $(-id)" : string(id)
    nd_gen = [label(st.id) for st in info if st.gen && st.id in nodata]; nd_src = [label(st.id) for st in info if !st.gen && st.id in nodata]
    isempty(nd_gen) || push!(warnings, "not simulated (no L4 ecoregion at the centroid, or outside the parameter set's ecoregions): stand(s) " * join(nd_gen, ", "))
    isempty(nd_src) || push!(warnings, "nothing of the vegetation source simulated for " * join(nd_src, ", ") * " (none of its pixels or micro-stands there, e.g. harvested; or plots outside the parameter set's ecoregions)")
    if anygen
        nno = count(s -> s.cohorts === nothing, values(gen_of))
        nno > 0 && push!(warnings, "$nno stand(s) have no generative cohorts (not in the generative map, or bare); they start empty (regeneration only)")
    end
    total_ac = sum(st.area_ac for st in sums; init = 0.0)
    (; plan = plan.name, source = "stands", nstands = length(sums), nplots_aoi = sum(st.nplots for st in sums; init = 0),
       nplots_sim = length(allunits), capped = false, acres = round(total_ac; digits = 1),
       sim_acres = round(sum(u[2] for u in allunits; init = 0.0); digits = 1),
       ncycles = ncyc, period = plan.period, cycles = cycles, dist = dist, domains = doms, ppe = ppe_out,
       engine = engine, warnings = warnings, warning_details = details, engine_info = engine_info, image = nothing,
       bau = PanEngine.bau_merge(bau_logs),      # business-as-usual harvest: acres cut per cycle by kind, over the stands (nothing without one)
       stands = [(; s.id, s.area_ac, s.nplots, s.nplots_sim, s.cycles,
                    map = Dict(k => [isnan(x) ? nothing : round(x; digits = 2) for x in v] for (k, v) in s.map)) for s in sums])
end

"""
Acre-weighted aggregation of simulation units `[(PlotResult, acres)]` into the per-cycle series of a response:
`(ncyc, cycles, dist)` — cycles = BA (ft²/ac, area-weighted), total volume (ft³), removed volume, carbon (t, via HA_PER_ACRE);
dist = per-cycle species × DBH-class tallies (count, BA).
"""
function _series(units, period)
    ncyc = maximum((length(v.metrics) for (v, _) in units); init = 0)
    cycles = map(1:ncyc) do i
        baw = 0.0; w = 0.0; vol = 0.0; rem = 0.0; ct = 0.0; cl = 0.0; el = (i - 1) * period
        for (v, a) in units
            i <= length(v.metrics) || continue
            m = v.metrics[i]
            baw += m.ba * a; w += a
            vol += m.tcuft * a
            rem += m.rem_tcuft * a
            isnan(m.carbon_total)   || (ct += m.carbon_total   * a * HA_PER_ACRE)
            isnan(m.carbon_live_ag) || (cl += m.carbon_live_ag * a * HA_PER_ACRE)
        end
        (; cycle = i - 1, elapsed = el,
           ba_ac = w > 0 ? round(baw / w; digits = 1) : 0.0,
           volume = round(vol; digits = 0),
           removed_volume = round(rem; digits = 0),
           carbon_total = round(ct; digits = 1),
           carbon_live_ag = round(cl; digits = 1))
    end
    # per-cycle species×DBH distribution (acres-weighted)
    dist = map(1:ncyc) do i
        agg = Dict{Tuple{Int16,Int},NTuple{2,Float64}}()
        syms = Dict{Int16,String}()
        for (v, a) in units
            i <= length(v.metrics) || continue
            g = get(v.dist, v.metrics[i].year, nothing); g === nothing && continue
            merge!(syms, v.spsym)
            for (k, val) in g
                c, b = get(agg, k, (0.0, 0.0))
                agg[k] = (c + val[1] * a, b + val[2] * a)
            end
        end
        [(; spcd = k[1], symbol = get(syms, k[1], ""), dbh_lo = k[2],
            count = round(v[1]; digits = 1), ba = round(v[2]; digits = 1)) for (k, v) in agg]
    end
    ncyc, cycles, dist
end

"""
PPE thinning mode (FVSjl): the cross-stand harvest budget decides WHICH plots are cut in each cycle to meet the resource
flow target; the plan's thin is then applied only to those plots, in those cycles. Every plot therefore carries its own
thin schedule, so the projection runs with a per-plot plan. Returns `(plan_for, ppe_out)`, or `(nothing, nothing)` when
the plan has no PPE thin.
"""
function _ppe_setup(plan, sim_cns, acres, cache)
    ppe_act = findfirst(a -> a.kind == "thin" && a.mode == "ppe", plan.actions)
    ppe_act === nothing && return (nothing, nothing)
    a = plan.actions[ppe_act]
    pol = FiaSim.LandscapePolicy(; common_year = _PPE_YEAR, target_expr = a.target_expr,
            priority_expr = a.priority_expr, credit_expr = a.credit_expr,
            cycles = plan.cycles, period = plan.period, mslabel = "ALL")
    lsc = FiaSim.simulate_landscape(sim_cns, acres, pol; cache_dir = cache)
    # cycle (1-based projection cycle) => set of plot CNs the budget selected
    cutmap = Dict{String,Vector{Int}}()
    for (i, c) in enumerate(lsc.cycles), cn in c.cut
        push!(get!(cutmap, cn, Int[]), i)
    end
    others = [x for x in plan.actions if !(x.kind == "thin" && x.mode == "ppe")]
    plan_for = function (cn)
        cyc = get(cutmap, cn, Int[])
        acts = copy(others)
        for k in cyc
            k >= a.cycle || continue                 # the budget starts at the action's cycle
            push!(acts, FiaSim.PlanAction(; kind = "thin", cycle = k, metric = a.metric,
                    target = a.target, direction = a.direction, species = a.species,
                    dbh_lo = a.dbh_lo, dbh_hi = a.dbh_hi))
        end
        FiaSim.ManagementPlan(; name = plan.name, cycles = plan.cycles, period = plan.period,
                                actions = acts)
    end
    ppe_out = (; variant = lsc.variant, nplots = lsc.nplots, nexcluded = lsc.nexcluded,
                 cycles = [(; elapsed = c.elapsed, target = c.target, resource = c.resource,
                              pct_of_target = c.pct_of_target, ncut = c.ncut,
                              nstands = c.nstands) for c in lsc.cycles])
    plan_for, ppe_out
end

function _simulate_response(geom5070, plan; engine::AbstractString = "fvs", raw_plan = nothing,
                            params_id = nothing, climate = nothing)
    app = _app()
    acres, tm2cn = _resolve_plots(geom5070)
    total_aoi_acres = sum(values(acres); init = 0.0)
    # cap to the largest-area plots for a bounded synchronous run
    cns = sort(collect(keys(acres)); by = cn -> -acres[cn])
    capped = length(cns) > _max_sim(app)
    sim_cns = capped ? cns[1:_max_sim(app)] : cns
    cache = get(ENV, "FE_CACHE_DIR", joinpath(app.datadir, "derived", "sim_cache"))   # FE_CACHE_DIR keeps runs out of the data dir

    # PPE thinning mode (FVSjl only): see `_ppe_setup`
    is_pan = startswith(engine, "pan-"); _pan_only(app, is_pan)
    plan_for, ppe_out = is_pan ? (nothing, nothing) : _ppe_setup(plan, sim_cns, acres, cache)
    warnings = String[]; engine_info = nothing; bau_log = nothing
    res = if is_pan
        # Pan engines take the frontend plan JSON as-is (grow/thin/plant + the LANDIS-style `harvest` kind + `bau_harvest`)
        own = _wants_owner_map(raw_plan) ? _map_owner(geom5070) : nothing      # an area, not stands: the class of most of its forest, for all of it
        from = _source_start(app, engine, sim_cns); isempty(from.cns) && !isempty(sim_cns) && error(from.note)
        r, warnings, engine_info, _, bau_log = PanEngine.pan_simulate(from.cns, acres, raw_plan, engine;
                                                             params_id = params_id, climate = climate, owner = own, stand_age = from.stand_age, planted_chance = from.planted_chance,
                                                             sites = _plot_sites(geom5070, tm2cn), cohorts = from.cohorts)
        warnings = _start_notes(from, _source_notes(app, warnings))
        own === nothing || push!(warnings, "harvest prescriptions: the owner class of most of the area's forest on the ownership map ($own) is used for all of it; select stands to give each stand its own class")
        r
    else
        FiaSim.simulate_plots(sim_cns, plan; cache_dir = cache, plan_for = plan_for)
    end

    units = [(v, acres[cn]) for (cn, v) in res]      # iteration order of `res`: keeps the float sums reproducible
    ncyc, cycles, dist = _series(units, plan.period)
    sim_acres = sum(u[2] for u in units; init = 0.0)

    # build the per-pixel projected layer (tm_id => per-cycle metrics) for the time slider
    layer = Dict{UInt32,Vector{FiaSim.CycleMetrics}}()
    for (tm, cn) in tm2cn
        v = get(res, cn, nothing)
        v === nothing || (layer[tm] = v.metrics)
    end
    SIM_LAYER[] = layer
    # auto-scale each map metric's color domain to this simulation's actual value range,
    # so the pixel colors visibly change across cycles (CONUS defaults are far too wide)
    doms = Dict{String,Tuple{Float64,Float64}}()
    for (mname, spec) in SIM_METRICS
        field = spec[1]; lo = Inf; hi = -Inf
        for v in values(layer), m in v
            x = Float64(getfield(m, field)); isnan(x) && continue
            lo = min(lo, x); hi = max(hi, x)
        end
        isfinite(lo) && hi > lo && (doms[mname] = (floor(lo), ceil(hi)))
    end
    SIM_DOMAINS[] = doms
    geom3857 = Aoi.to3857(geom5070)
    SIM_AOI[] = geom3857
    # pre-render + cache every (metric, cycle) AOI image; the slider just swaps them
    imgmeta = ncyc > 0 && !isempty(layer) ? _render_sim_images(geom3857, layer, doms, ncyc) : nothing

    (; plan = plan.name, nplots_aoi = length(acres), nplots_sim = length(res),
       capped = capped, acres = round(total_aoi_acres; digits = 1),
       sim_acres = round(sim_acres; digits = 1),
       ncycles = ncyc, period = plan.period, cycles = cycles, dist = dist,
       domains = doms,        # auto-scaled color domains per map metric (for the legend)
       ppe = ppe_out,         # PPE thinning mode: the per-cycle budget flow + how many plots it cut
       engine = engine, warnings = warnings, engine_info = engine_info,
       bau = PanEngine.bau_merge(Any[bau_log]),  # business-as-usual harvest: acres cut per cycle by kind (nothing without one)
       image = imgmeta)       # cached AOI raster overlay: token, corners (lon/lat), size, metrics
end

"Serve a scenario's pre-rendered cached AOI raster for (token, metric, cycle). The token
selects the SCENARIO (each simulation caches its own set); browser-cacheable immutably."
function _simimage_handler(token::Int, metric::String, cycle::Int)
    imgs = get(SIM_IMAGES[], token, nothing)
    imgs === nothing && return HTTP.Response(404)
    png = get(imgs, (metric, cycle), nothing)
    png === nothing && return HTTP.Response(404)
    HTTP.Response(200, ["Content-Type" => "image/png",
                        "Cache-Control" => "public, max-age=31536000, immutable"];
                  body = png)
end


# JSON3 objects → plain Dict/Vector (so they can be re-serialized to the Pan worker)
_plain(x) = x === nothing ? nothing : x isa JSON3.Object ? Dict{String,Any}(String(k) => _plain(v) for (k, v) in pairs(x)) :
            x isa JSON3.Array ? Any[_plain(v) for v in x] : x
# Riparian stands (standmap G78: `riparian` 1 in the stands layer; the page sends `riparian` with such a stand):
# their run takes the plan without its cutting actions, whatever cuts: a planned harvest or thinning, the survival model, the prescriptions.
# Planting, growth and the loss of forest land stay.
const _CUT_KINDS = ("harvest", "thin", "bau_harvest", "rx_harvest")
_cuts(p) = p !== nothing && any(a -> String(get(a, "kind", "")) in _CUT_KINDS, get(p, "actions", Any[]))
function _no_cut_plan(p)
    p === nothing && return nothing
    d = Dict{String,Any}(String(k) => v for (k, v) in pairs(p))          # the plan itself is not changed: the other stands run with it
    d["actions"] = Any[a for a in get(d, "actions", Any[]) if !(String(get(a, "kind", "")) in _CUT_KINDS)]
    d
end
_riparian_ids(stands) = Set{Int}(Int(st.id) for st in stands if get(st, :riparian, false) === true)
# FVS plan parser input without the Pan-only `harvest` actions
_strip_harvest(p) = (d = _plain(p); d["actions"] = [a for a in get(d, "actions", Any[]) if get(a, "kind", "") != "harvest"]; JSON3.read(JSON3.write(d)))

const SAMPLES = normpath(joinpath(@__DIR__, "..", "samples"))
function _samples_index()
    f = joinpath(SAMPLES, "index.json")
    isfile(f) ? JSON3.read(read(f, String)) : (; params = [], aois = [], bundles = [], climates = [])
end
function _sample_file(name::AbstractString)
    p = normpath(joinpath(SAMPLES, name))
    (startswith(p, SAMPLES) && isfile(p)) || return HTTP.Response(404, JSON3.write((; error = "no sample $name")))
    ct = endswith(p, ".yaml") || endswith(p, ".yml") ? "text/yaml" : "application/json"
    HTTP.Response(200, ["Content-Type" => ct], read(p))
end

"AOI-weighted climate series for the climate modal (Pan PnET)."
function _climate_preview_response(geom5070, climate, start_year, years)
    acres, tm2cn = _resolve_plots(geom5070)
    cns = sort(collect(keys(acres)); by = cn -> -acres[cn])
    length(cns) > MAX_SIM_PLOTS && (cns = cns[1:MAX_SIM_PLOTS])
    isempty(cns) && return (; error = "no plots resolved in the AOI")
    PanEngine.pan_climate_preview(cns, acres, climate; start_year = start_year, years = years, sites = _plot_sites(geom5070, tm2cn))
end

"""A source enters under its id once: a second folder with an id already there is left out with a warning (the first by name stays). Two
folders of one id once let a kept copy stand in for the product without a word."""
function _add_source!(a, dir, apps = APPS)
    if haskey(apps, a.id)
        @warn "raster vegetation source left out: its id is already loaded from another folder" id = a.id dir = dir
        return false
    end
    apps[a.id] = a; true
end

# ---- what the server found (docs/USABILITY.md E12): every data folder and file it looks for, found or not, the path, and what is off without it.
# Logged at the start as one table and served at /api/health; the page's "About" shows it. The Pan worker's own files are read by the worker:
# here only whether the path that serve_pan.sh gives it is there ----
function _data_table()
    rows = NamedTuple[]
    add(what, path, without) = push!(rows, (; what, path = String(path), found = !isempty(path) && ispath(path), without))
    env(v) = get(ENV, v, "")
    add("TreeMap 2022 (raster, plot table, tree table)", isassigned(APP) ? APP[].datadir : default_datadir(), "nothing: the server does not start without it")
    for d in raster_source_dirs()
        add("folder of vegetation sources beside TreeMap", d, "only TreeMap is offered as the vegetation source")
    end
    add("county stand map (FE_COUNTY_STANDS)", joinpath(COUNTY_STANDS_DIR[], "index.json"), "no stands layer: only drawn and uploaded areas")
    add("TreeMap stand tables (FE_TREEMAP_TABLES)", TREEMAP_TABLES[], "HBAD4P cannot start from TreeMap's plots")
    add("ownership map (FE_OWNER_TIF)", OWNER_TIF[], "Harvest as usual cannot read the owner from the map: an owner class is chosen instead")
    add("site class map (FE_SITE_TIF)", SITE_TIF[], "the engines take the site class from the nearest inventory plots")
    add("EPA level-4 ecoregions (ECO_L4_SHP)", ECO_L4_SHP[], "no level-4 ecoregion is read for a place (the Pan engines' climate and region need it)")
    add("FIA database for FVSjl (FIA_DB)", FiaSim.master_db(), "FVSjl cannot run")
    add("Pan engines (PAN_REPO, tools/pan_worker.jl)", joinpath(PanEngine.pan_repo(), "tools", "pan_worker.jl"), "only FVSjl runs: the Pan engines are off")
    add("harvest prescriptions (PAN_RX_RULES)", PanEngine.rx_rules_path(), "Harvest as usual offers the survival model only, not the prescriptions")
    add("FIA plots to explore (FIA_TRAJ_DB)", FiaTrajectories.db_path(), "the group \"Explore FIA plots\" stays empty")
    add("samples (parameter sets, areas, bundles)", joinpath(SAMPLES, "index.json"), "no samples are offered")
    for (v, what, without) in (("PAN_FIA_DB", "FIA records for the Pan engines (PAN_FIA_DB)", "the Pan engines cannot start from inventory plots"),
                               ("PAN_CLIMATE_DB", "climate for PnET (PAN_CLIMATE_DB)", "PnET runs on its cached climate; climate scenarios are off"),
                               ("PAN_SOLUS", "SOLUS soils (PAN_SOLUS)", "PnET takes no soil of the place"),
                               ("PAN_PNET_CLIMATE", "PnET climate by ecoregion (PAN_PNET_CLIMATE)", "PnET's climate by ecoregion is missing"),
                               ("PAN_SOIL_CSV", "plot soils (PAN_SOIL_CSV)", "the Pan engines take no soil of the plots"),
                               ("PAN_CO2_CSV", "CO₂ by year (PAN_CO2_CSV)", "PnET takes no CO₂ series"))
        haskey(ENV, v) ? add(what, env(v), without) : push!(rows, (; what, path = "(not set: the Pan worker's own default)", found = missing, without))
    end
    rows
end
"The table of _data_table as lines for the log: found / missing, what, the path, what is off without it."
_data_lines(rows) = join(["$(r.found === missing ? "  ?    " : r.found ? "  found" : "  MISSING") | $(rpad(r.what, 48)) | $(r.path)" * (r.found === true ? "" : "  -> without it: $(r.without)") for r in rows], "\n")
_health() = (; version = EXPLORER_VERSION[], ok = true, data = [(; r.what, r.path, found = r.found === missing ? nothing : r.found, r.without) for r in _data_table()],
              pan = PanEngine.pan_status(), dev = _dev_mode())
"FE_DEV=1: the page's files are read anew at every request (Oxygen dynamicfiles), so a change of the page needs no restart. Off by default."
_dev_mode() = get(ENV, "FE_DEV", "0") == "1"

function start_server!(app::App = init_app(); host = "127.0.0.1", port = 8080)
    APP[] = app
    @info "county stands" folder = COUNTY_STANDS_DIR[] there = isfile(joinpath(COUNTY_STANDS_DIR[], "index.json"))     # which folder this start serves (FE_COUNTY_STANDS)
    for dir in raster_source_dirs(), d in (isdir(dir) ? sort(readdir(dir; join = true)) : String[])     # the raster vegetation sources beside TreeMap (standmap g31_fe_raster.py, g33_unit_stats.py)
        isfile(joinpath(d, "source.json")) || continue
        try
            a = init_raster_source(d)
            _add_source!(a, d) && @info "raster vegetation source" id = a.id dir = d ids = (a.units === nothing ? length(a.st.by_tm) : a.units.n)
        catch e
            @warn "raster vegetation source not loaded" dir = d exception = e
        end
    end

    @get "/tiles/{attr}/{z}/{x}/{y}" function (req, attr::String, z::String, x::String, y::String)
        try
            yi = parse(Int, first(split(first(split(y, '?')), '.')))   # strip ".png" (and a query that the router left on the segment)
            src = get(HTTP.queryparams(HTTP.URI(req.target)), "source", "")
            return with_source(() -> _tile_handler(attr, parse(Int, z), parse(Int, x), yi), src)
        catch e
            @warn "tile error" attr z x y exception = e
            return HTTP.Response(204)   # empty tile
        end
    end

    # bare land that was forest and was not converted, of a raster source's forest-land classes (?source=; none named: the first source that has them)
    # the forest-land class at a point, and why converted ground is converted: /landat?lon=&lat=&source=
    @get "/landat" function (req)
        js = ["Content-Type" => "application/json"]
        try
            q = HTTP.queryparams(HTTP.URI(req.target)); app = _land_app(get(q, "source", "")); app === nothing && return HTTP.Response(404, js; body = JSON3.write((; error = "no source with forest-land classes")))
            lon = parse(Float64, get(q, "lon", "")); lat = parse(Float64, get(q, "lat", ""))
            (-180 <= lon <= 180 && -90 <= lat <= 90) || return HTTP.Response(400, js; body = JSON3.write((; error = "lon, lat out of range")))
            return HTTP.Response(200, js; body = JSON3.write(_land_at(app, lon, lat)))
        catch e
            e isa ArgumentError && return HTTP.Response(400, js; body = JSON3.write((; error = "lon and lat are numbers")))
            @warn "land at a point" exception = e
            return HTTP.Response(500, js; body = JSON3.write((; error = "the classes could not be read")))
        end
    end
    # (kind: bare, or converted: was forest or holds trees, now developed or farm land or a road, or possible: the converted ground that could be forest land)
    @get "/landtiles/{kind}/{z}/{x}/{y}" function (req, kind::String, z::String, x::String, y::String)
        try
            (haskey(LAND_TILE_KINDS, kind) || kind == "change" || kind == "possible") || return HTTP.Response(404)
            app = _land_app(get(HTTP.queryparams(HTTP.URI(req.target)), "source", "")); app === nothing && return HTTP.Response(204)
            return _land_tile(app, parse(Int, z), parse(Int, x), parse(Int, first(split(first(split(y, '?')), '.'))), kind)
        catch e
            @warn "land tile error" kind z x y exception = e
            return HTTP.Response(204)
        end
    end

    # cached AOI raster overlay: /simimage/{token}/{metric}/{cycle}.png . The token
    # (bumped per simulation/scenario) selects which scenario's cached raster set to serve.
    @get "/simimage/{token}/{metric}/{cycle}" function (req, token::String, metric::String, cycle::String)
        try
            return _simimage_handler(parse(Int, token), metric, parse(Int, first(split(cycle, '.'))))
        catch e
            @warn "simimage error" exception = e
            return HTTP.Response(404)
        end
    end

    @get "/countystands/{file}" function (req, file::String)     # the stands of a county: index.json, <GEOID>.geojson; all counties tiled: stands.pmtiles (by byte range)
        first(split(file, '?')) == "stands.pmtiles" ? _county_tiles_range(HTTP.header(req, "Range", "")) : _county_stands_file(file)
    end

    @get "/api/attrs" function (req)
        [(; name = s.name, label = s.label, units = s.units, lo = s.lo, hi = s.hi,
            cmap = _cmap_name(s.cmap))
         for s in sort(collect(values(ATTRS)); by = s -> s.name)]
    end

    @get "/api/health" function (req)       # what the server found (E12): the same table as the log's at the start
        _health()
    end

    @get "/api/simprogress" function (req)
        FiaSim.progress()
    end

    @get "/api/meta" function (req)
        (; version = EXPLORER_VERSION[], default_attr = DEFAULT_ATTR, bounds = CONUS_BOUNDS_4326,
           nplots_total = length(app.st.by_tm), max_stands = MAX_STANDS,
           sources = vcat(SOURCES, [(; id = a.id, name = String(a.info.name), detail = String(a.info.detail), active = true, raster = true, pan_only = true, kind = String(get(a.info, :kind, "plots")),
                                       attrs = a.units === nothing ? nothing : sort([k for (k, v) in ATTRS if uppercase(String(v.field)) in a.units.attr_names]),      # the display attributes a statistics source holds
                                       bounds = a.info.bounds, year = a.info.year, land = a.land === nothing ? nothing : get(a.info, :land, nothing),
                                       land_change = _land_change(a) !== nothing) for a in sort(collect(values(APPS)); by = a -> a.id)]),
           engines = ENGINES, pan = PanEngine.pan_status(),
           stand_map = isfile(joinpath(COUNTY_STANDS_DIR[], "index.json")) ? basename(rstrip(COUNTY_STANDS_DIR[], ['/', '\\'])) : nothing)     # the folder's name, for the page's stands line (no stand map: nothing, and the page says what to set)
    end

    # AOI: JSON body {"geometry": <geojson geometry>} (drawn), or raw file upload
    @post "/api/aoi" function (req)
        ct = HTTP.header(req, "Content-Type", "")
        try
            if occursin("application/json", ct)
                body = JSON3.read(String(req.body))
                geom = Aoi.geom_from_geojson(JSON3.write(body.geometry))
                return with_source(() -> _aoi_response(geom), get(body, :source, nothing))
            else
                fname = HTTP.header(req, "X-Filename", "aoi.geojson")
                geom = Aoi.geom_from_upload(Vector{UInt8}(req.body), fname)
                isempty(HTTP.header(req, "X-Geometry-Only", "")) || return (; geometry = JSON3.read(Aoi.geojson4326(geom)))      # the page only needs the polygons (to select stands by)
                return with_source(() -> _aoi_response(geom), HTTP.header(req, "X-Source", ""))
            end
        catch e
            @warn "aoi error" exception = (e, catch_backtrace())
            return HTTP.Response(400, JSON3.write((; error = string(e))))
        end
    end

    # Phase 2: run a management plan on the AOI's plots -> per-cycle aggregate
    _simulate_route = function (body)
        FiaSim._PROG.units_total[] = 0; FiaSim._PROG.units_done[] = 0      # (set again by a run stand by stand)
        engine = String(get(body, :engine, "fvs"))
        engine == "fvsjl" && (engine = "fvs")
        plan = engine == "fvs" ? _parse_plan(body.plan) :
               _parse_plan(_strip_harvest(body.plan))    # Pan: parsed only for name/cycles/period
        pid = get(body, :params_id, nothing)
        if haskey(body, :stands) && body.stands !== nothing
            veg = String(something(get(body, :vegetation, nothing), "treemap"))
            stands = _stand_units(body.stands, veg)             # every polygon with its own vegetation (the request's where it names none)
            return _simulate_stands_response(stands, plan; engine = engine, raw_plan = _plain(body.plan),
                                             params_id = pid === nothing ? nothing : String(pid),
                                             climate = _plain(get(body, :climate, nothing)),
                                             vegetation = veg, riparian = _riparian_ids(body.stands))
        end
        geom = Aoi.geom_from_geojson(JSON3.write(body.geometry))
        return _simulate_response(geom, plan; engine = engine, raw_plan = _plain(body.plan),
                                  params_id = pid === nothing ? nothing : String(pid),
                                  climate = _plain(get(body, :climate, nothing)))
    end

    @post "/api/simulate" function (req)
        try
            body = JSON3.read(String(req.body))
            return with_source(() -> _simulate_route(body), get(body, :source, nothing))
        catch e
            @warn "simulate error" exception = (e, catch_backtrace())
            return HTTP.Response(400, JSON3.write((; error = string(e))))
        end
    end

    # PPE cross-stand harvest budget (landscape flow) over the AOI's plots
    @post "/api/landscape" function (req)
        try
            body = JSON3.read(String(req.body))
            geom = Aoi.geom_from_geojson(JSON3.write(body.geometry))
            pol = _parse_policy(body.policy)
            return _landscape_response(geom, pol)
        catch e
            @warn "landscape error" exception = (e, catch_backtrace())
            return HTTP.Response(400, JSON3.write((; error = string(e))))
        end
    end

    # ---- Pan engine (Biomass Succession / PnET / HBAD) ----
    @get "/api/pan/samples" function (req)
        _samples_index()
    end
    @get "/api/pan/sample" function (req)
        q = HTTP.queryparams(HTTP.URI(req.target))
        _sample_file(get(q, "file", ""))
    end
    @get "/api/rx_rules" function (req)                      # the harvest prescriptions' rules, for the page's table (read only: a run's changes travel with its plan)
        p = PanEngine.rx_rules_path()
        isfile(p) || return HTTP.Response(404, ["Content-Type" => "application/json", "X-Owner-Map" => (isfile(OWNER_TIF[]) ? "yes" : "no")]; body = JSON3.write((; error = "no harvest prescriptions file in the Pan checkout (data/harvest_rx_gafl.json)")))      # (the survival model asks here too whether the ownership map is on this server)
        HTTP.Response(200, ["Content-Type" => "application/json", "X-Owner-Map" => (isfile(OWNER_TIF[]) ? "yes" : "no")]; body = read(p, String))      # (the page offers "from the ownership map" only where the map is)
    end
    @get "/api/pan/default_params" function (req)
        q = HTTP.queryparams(HTTP.URI(req.target))
        try
            return PanEngine.pan_default_params(get(q, "plugin", "biomass"))
        catch e
            return HTTP.Response(400, JSON3.write((; error = sprint(showerror, e))))
        end
    end
    @post "/api/pan/params" function (req)
        try
            return PanEngine.pan_load_params(String(req.body))
        catch e
            return HTTP.Response(400, JSON3.write((; error = sprint(showerror, e))))
        end
    end
    @post "/api/pan/climate_preview" function (req)
        try
            body = JSON3.read(String(req.body))
            geom = Aoi.geom_from_geojson(JSON3.write(body.geometry))
            return with_source(() -> _climate_preview_response(geom, _plain(get(body, :climate, nothing)),
                                             Int(get(body, :start_year, 2025)), Int(get(body, :years, 100))), get(body, :source, nothing))
        catch e
            @warn "climate preview error" exception = (e, catch_backtrace())
            return HTTP.Response(400, JSON3.write((; error = sprint(showerror, e))))
        end
    end

    # optional layer: FIA plots -> tree trajectories (src/FiaTrajectories.jl; read-only DuckDB)
    FiaTrajectories.register!()

    # static frontend. no-cache: the browser asks again on every load (the files carry no validators, so a browser that
    # kept a copy went on running the old front end after an update)
    # FE_DEV=1 (docs/USABILITY.md E13): Oxygen's dynamicfiles reads a file at each request (Oxygen 1.11 src/core.jl dynamicfiles: the route calls
    # file(filepath) per request, where staticfiles reads it once when mounted); the routes are of the files there at the start, so a NEW file
    # still needs a restart
    (_dev_mode() ? dynamicfiles : staticfiles)(PUBLIC, "/"; headers = ["Cache-Control" => "no-cache"])
    _dev_mode() && @info "FE_DEV=1: the page's files are read anew at every request (a new file still needs a restart)"

    try                                         # (a fault in the table must never stop the start)
        @info "what this server found (also at /api/health)\n" * _data_lines(_data_table())
    catch err
        @warn "the table of what the server found could not be made" err
    end
    PanEngine.autostart!()   # warm the Pan worker in the background (PAN_AUTOSTART=0 to disable)
    @info "Forest Growth Explorer serving — press Ctrl-C to stop" host port public = PUBLIC

    # Run Oxygen ASYNC and own the interrupt ourselves. Oxygen's own async=false
    # path flips exit_on_sigint off and blocks in wait(); the HTTP accept loop then
    # keeps the process alive so Ctrl-C appears ignored. Here SIGINT is delivered to
    # our sleep loop as an InterruptException, we terminate() and return cleanly.
    if Tls.enabled()                                     # HTTPS on host:port; plain HTTP only on loopback (FE_PLAIN_PORT, default port + 1)
        plain = parse(Int, get(ENV, "FE_PLAIN_PORT", string(port + 1)))
        Tls.serve_tls(; host = host, port = port, plain_port = plain)
        @info "HTTPS on https://$(Tls.hostport(host, port)) (plain HTTP on 127.0.0.1:$plain only)" cert = Tls.tls_files()[1]
    else
        serve(; host = host, port = port, async = true)
    end
    Base.exit_on_sigint(false)
    try
        while true
            sleep(0.5)
        end
    catch e
        e isa InterruptException || rethrow()
        @info "shutting down"
    finally
        Tls.close_tls()
        try
            terminate()
        catch
        end
    end
    return nothing
end
