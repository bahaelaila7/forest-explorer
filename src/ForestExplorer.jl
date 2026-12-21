"""
    ForestExplorer

Localhost web app: display the USFS TreeMap 2022 CONUS raster, resolve an AOI
polygon to its FIA plots, and chart species / DBH-class distributions of the
forest — with FVSjl growth projection behind a single `simulate` boundary.

Data (raster, VAT, tree table, offset index) lives OUTSIDE the repo, under a
data directory resolved from the `init_app` argument, else the `TREEMAP_DATA`
env var, else a default derived from this module's location (see `default_datadir`).
"""
module ForestExplorer

import JSON3
include("Raster.jl")
include("TreeList.jl")
include("VAT.jl")
include("Color.jl")
include("Aoi.jl")
include("Aggregate.jl")
include("Units.jl")       # a source of micro-stands that hold stand statistics (no tree list)
include("FiaSim.jl")
include("PanEngine.jl")
include("FiaTrajectories.jl")   # optional FIA plots / tree-trajectories layer

using .Raster, .TreeList, .VAT, .Color, .Aoi, .Aggregate, .FiaSim, .PanEngine
import .Units

export App, init_app, AttrSpec, ATTRS

# --- display attribute registry ---------------------------------------------
struct AttrSpec
    name::String
    label::String
    units::String
    cmap::Color.Colormap
    lo::Float64
    hi::Float64
    field::Symbol          # StandRecord field to read
end

const ATTRS = Dict{String,AttrSpec}(
    "carbon_l"   => AttrSpec("carbon_l","Live aboveground carbon","tons/ac",Color.GREENS, 0, 60, :carbon_l),
    "drybio_l"   => AttrSpec("drybio_l","Aboveground live biomass","tons/ac",Color.GREENS, 0,120, :drybio_l),
    "volcfnet_l" => AttrSpec("volcfnet_l","Live net volume","ft³/ac",       Color.VIRIDIS,0,8000,:volcfnet_l),
    "balive"     => AttrSpec("balive","Live basal area","ft²/ac",           Color.VIRIDIS,0,250, :balive),
    "qmd"        => AttrSpec("qmd","Quadratic mean diameter","in",          Color.MAGMA,  0, 24, :qmd),
    "tpa_live"   => AttrSpec("tpa_live","Live trees per acre","/ac",        Color.VIRIDIS,0,1500,:tpa_live),
    "standht"    => AttrSpec("standht","Dominant stand height","ft",        Color.VIRIDIS,0,150, :standht),
    "canopypct"  => AttrSpec("canopypct","Live canopy cover","%",           Color.GREENS, 0,100, :canopypct),
)
const DEFAULT_ATTR = "carbon_l"

# --- application state -------------------------------------------------------
struct App
    datadir::String
    rasterctx::Raster.RasterCtx
    st::Union{Nothing,VAT.StandTable}        # nothing for a source of micro-stand statistics (`units`)
    tt::Union{Nothing,TreeList.TreeTable}
    id::String                               # the source's id (SOURCES / the request's `source`)
    cohorts::Union{Nothing,Dict{Int,Any}}    # a source whose ids are cohort tables and not FIA plots: id => rows (sym, age, tph, qmd_cm, ht_m, cr)
    info::Any                                # its source.json (nothing for TreeMap)
    land::Union{Nothing,Raster.RasterCtx}    # the forest-land classes of its ground (land.tif: 1 forest land with trees, 2 bare: cleared in the last years, not converted, 3 converted), where it has them
    units::Union{Nothing,Units.UnitStats}    # a source whose ids are micro-stands with statistics read from the stand embedding's latent (Units.jl)
end
App(datadir, rasterctx, st, tt) = App(datadir, rasterctx, st, tt, "treemap2022", nothing, nothing, nothing, nothing)

"""
    init_raster_source(dir) -> App

A raster vegetation source in TreeMap's own layout, written by standmap's `g31_fe_raster.py` (the AlphaEarth-anchored vegetation map):
`ids.tif` (uint32 ids), `ids.tif.vat.dbf` (TreeMap's plot-table columns), `tree_table.csv` + `treetable_index.bin`, `cohorts.json`
(an id's stand table as cohorts: what the Pan engines start from; an id without a row is bare forest land) and `source.json`;
`land.tif` where the source has it (the forest-land classes of its ground).
No FIA plot stands behind an id (PLT_CN is 0): the engines run on the cohorts.
"""
function init_raster_source(dir::AbstractString)
    info = JSON3.read(read(joinpath(dir, "source.json"), String)); land = isfile(joinpath(dir, "land.tif")) ? Raster.RasterCtx(joinpath(dir, "land.tif")) : nothing
    String(get(info, :kind, "")) == "units" &&                 # micro-stands with statistics of the latent: no plot table, no tree table
        return App(String(dir), Raster.RasterCtx(joinpath(dir, "ids.tif")), nothing, nothing, String(info.id), nothing, info, land, Units.load(dir, info))
    j = JSON3.read(read(joinpath(dir, "cohorts.json"), String))
    coh = Dict{Int,Any}(parse(Int, String(k)) => v for (k, v) in pairs(j.stands))
    App(String(dir), Raster.RasterCtx(joinpath(dir, "ids.tif")), VAT.load_vat(joinpath(dir, "ids.tif.vat.dbf")),
        TreeList.TreeTable(joinpath(dir, "tree_table.csv"), joinpath(dir, "treetable_index.bin")), String(info.id), coh, info, land, nothing)
end

"The folder of raster vegetation sources: `FE_RASTER_SOURCES`, else `<workspace root>/standmap/data/fe_raster` (one sub-folder a source)."
raster_sources_dir() = get(ENV, "FE_RASTER_SOURCES", joinpath(get(ENV, "WORKSPACE", normpath(joinpath(@__DIR__, "..", "..", "..", ".."))), "standmap", "data", "fe_raster"))
"The folders searched for raster sources: `FE_RASTER_SOURCES` (several joined by ':'), else standmap's `data/fe_raster` and `data/fe_units`."
raster_source_dirs() = haskey(ENV, "FE_RASTER_SOURCES") ? String.(split(ENV["FE_RASTER_SOURCES"], ':'; keepempty = false)) : [raster_sources_dir(), joinpath(dirname(raster_sources_dir()), "fe_units")]

"""
    init_app(datadir=default_datadir()) -> App

Load the VAT (65k plots, ~instant) and bind the tree-table offset index and the
raster. The 4.85 GB raster is memory-mapped by GDAL, not read up front.

The data directory is resolved (in order): the `datadir` argument, the
`TREEMAP_DATA` environment variable, else a default derived from this module's
own location (`<repo-parent>/treemap`) — no absolute path is hard-coded.
"""
function default_datadir()
    haskey(ENV, "TREEMAP_DATA") && return ENV["TREEMAP_DATA"]
    # this file: <root>/apps/forest-explorer/src/ForestExplorer.jl
    # data sits beside the repo root: <root>/../treemap  ==  <repo-parent>/treemap
    normpath(joinpath(@__DIR__, "..", "..", "..", "..", "treemap"))
end

function init_app(datadir::AbstractString = default_datadir())
    dd = joinpath(datadir, "Data")
    tif = joinpath(dd, "TreeMap2022_CONUS.tif")
    vat = joinpath(dd, "TreeMap2022_CONUS.tif.vat.dbf")
    csv = joinpath(dd, "TreeMap2022_CONUS_Tree_Table.csv")
    idx = joinpath(datadir, "derived", "treetable_index.bin")
    @info "loading VAT" vat
    st = VAT.load_vat(vat)
    @info "binding tree table" csv idx
    tt = TreeList.TreeTable(csv, idx)
    App(String(datadir), Raster.RasterCtx(tif), st, tt)
end

"Return a `tm_id -> Float64` value function for a display attribute (NaN = none)."
function attr_valfn(app::App, attr::AbstractString)
    spec = get(ATTRS, attr, ATTRS[DEFAULT_ATTR])
    f = spec.field
    if app.units !== nothing                                   # a micro-stand's attribute: a column of its statistics (an attribute it does not hold: none)
        u = app.units; col = findfirst(==(uppercase(String(f))), u.attr_names); col === nothing && return tm -> NaN
        zero0 = uppercase(String(f)) in ("BALIVE", "TPA_LIVE")             # bare forest land (number 0): no basal area and no stems; a diameter or a height it has none
        return tm -> (1 <= tm <= u.n ? Float64(@inbounds u.attrs[col, tm]) : (tm == 0 && zero0) ? 0.0 : NaN)
    end
    st = app.st
    return tm -> begin
        rec = VAT.stand(st, tm)
        rec === nothing ? NaN : Float64(getfield(rec, f))
    end
end

include("Tls.jl")      # optional HTTPS (FE_TLS_CERT / FE_TLS_KEY)
include("Server.jl")   # defines start_server! into this module

__init__() = _read_settings!()   # the environment's folders and files, read at every start (Server.jl), not only when the package is compiled

end # module
