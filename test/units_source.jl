# A source of stand statistics (kind `units`), checked without a server: the reader against the Python reference (`g33_unit_stats.py reference`),
# tiles, the area summary against the micro-stands' stored attribute, cohorts, FVSjl refused. Exit code 0 and UNITS_SMOKE_DONE: passed.
#   julia --project=apps/forest-explorer --threads=4 apps/forest-explorer/test/units_source.jl      (TREEMAP_DATA set; UNITS_SOURCE, UNITS_LON, UNITS_LAT)
using ForestExplorer
const FE = ForestExplorer
import JSON3
app = FE.init_app(); FE.APP[] = app
dir = joinpath(dirname(FE.raster_sources_dir()), "fe_units", get(ENV, "UNITS_SOURCE", "baker_2025")); println("dirs searched: ", FE.raster_source_dirs())
a = FE.init_raster_source(dir); FE.APPS[a.id] = a; u = a.units
println("source ", a.id, " | micro-stands ", u.n, " | draws ", u.nb, " | slots ", u.ns, " | attrs ", u.attr_names, " | land ", a.land !== nothing)
ref = JSON3.read(read(joinpath(dir, "reference.json"), String)); worst = 0.0; same = true
for r in ref.units
    i = Int(r.unit); w = FE.Units.weights(u, i); S, B, SH, SC = FE.Units.table(u, w); co = FE.Units.cohorts(u, S, B, SH, SC)
    global worst = max(worst, abs(maximum(w) - r[Symbol("top weight")]) / r[Symbol("top weight")], abs(sum(S) - r.stems) / r.stems, abs(sum(B) - r[Symbol("basal area")]) / r[Symbol("basal area")])
    ok = argmax(w) == r[Symbol("top draw")] && length(co) == length(r.cohorts) && all(c["sym"] == String(q[1]) && abs(c["age"] - q[2]) <= 0.11 && abs(c["tph"] - q[3]) <= 1e-3 * max(1, q[3]) && abs(c["qmd_cm"] - q[4]) <= 0.011 && abs(c["ht_m"] - q[5]) <= 0.011 && abs(c["cr"] - q[6]) <= 0.0011 for (c, q) in zip(co, r.cohorts))
    ok || (println("  differs at micro-stand ", i, ": ", length(co), " vs ", length(r.cohorts), " | ", isempty(co) ? nothing : co[1], " vs ", isempty(r.cohorts) ? nothing : r.cohorts[1]); global same = false)
end
(same && worst < 1e-9) || error("the reader does not give the reference")
println("against the Python reference (", length(ref.units), " micro-stands): cohorts the same: ", same, " | largest relative difference of the top weight and the table's sums: ", worst)
# tiles and an AOI
lon, lat = parse(Float64, get(ENV, "UNITS_LON", "-82.3")), parse(Float64, get(ENV, "UNITS_LAT", "30.33"))
tile(z) = (n = 2.0^z; (floor(Int, (lon + 180) / 360 * n), floor(Int, (1 - log(tan(deg2rad(lat)) + 1 / cos(deg2rad(lat))) / pi) / 2 * n)))
for attr in ("balive", "qmd", "carbon_l")
    x, y = tile(11); r = FE.with_source(() -> FE._tile_handler(attr, 11, x, y), a.id); ids = FE.Raster.warp_tile(a.rasterctx, 11, x, y); f = FE.attr_valfn(a, attr); v = [f(t) for t in ids if t != FE.Raster.NODATA]
    println("tile ", attr, " ", r.status, " ", length(r.body), " bytes | pixels with a micro-stand ", length(v), " | values (min, median, max) ", isempty(v) || all(isnan, v) ? "none" : round.((minimum(v), sort(v)[end ÷ 2 + 1], maximum(v)); digits = 1))
end
d = 0.02; gj = """{"type":"Polygon","coordinates":[[[$(lon-d),$(lat-d)],[$(lon+d),$(lat-d)],[$(lon+d),$(lat+d)],[$(lon-d),$(lat+d)],[$(lon-d),$(lat-d)]]]}"""; geom = FE.Aoi.geom_from_geojson(gj)
t = @elapsed o = FE.with_source(() -> FE._aoi_response(geom), a.id)
println("AOI: micro-stands ", o.nplots, " pixels ", o.npixels, " acres ", o.acres, " | basal area total ", o.ba_total, " = ", round(o.ba_total / o.acres; digits = 1), " ft2/ac | stems/ac ", round(o.tpa_expanded / o.acres; digits = 0), " | cells ", length(o.cells), " | ", round(t; digits = 2), " s")
println("   first cells ", [(c.symbol, c.dbh_lo, c.ba) for c in o.cells[1:min(end, 4)]])
acres, tm2cn = FE.with_source(() -> FE._resolve_plots(geom), a.id); cns = sort(collect(keys(acres)); by = c -> -acres[c]); viaattr = sum(acres["aes:$(Int(tm))"] * u.attrs[1, tm] for tm in keys(tm2cn) if tm != 0)
abs(viaattr - o.ba_total) <= 1e-5 * viaattr || error("the area summary's basal area is not the micro-stands' own: $(o.ba_total) vs $viaattr")
for _ in 1:5; o2 = FE.with_source(() -> FE._aoi_response(geom), a.id); o2.ba_total == o.ba_total || error("the area summary differs between calls"); end
println("   the same basal area from the micro-stands' stored attribute: ", round(viaattr; digits = 1), " | units ", length(cns), " first ", first(cns, 2))
# bare forest land (number 0 of the ids): counted in the area, one unit without trees
bare = get(acres, "aes:0", 0.0); abs(bare - o.bare_acres) <= 0.06 || error("the bare acres of the summary are not the bare unit's: $(o.bare_acres) vs $bare")
abs(sum(values(acres)) - o.acres) <= 0.06 || error("the units' acres are not the summary's: $(sum(values(acres))) vs $(o.acres)")
println("   bare forest land: ", o.bare_acres, " acres of ", o.acres, " | a unit of its own: ", haskey(acres, "aes:0"))
t = @elapsed coh = FE.with_source(() -> FE._source_cohorts(FE._app(), cns), a.id); n = [length(v) for (c, v) in coh if c != "aes:0"]
haskey(coh, "aes:0") && (isempty(coh["aes:0"]) || error("the bare unit holds cohorts")); cns = filter(!=("aes:0"), cns)
println("   cohorts for ", length(coh), " micro-stands in ", round(t; digits = 2), " s | cohorts a micro-stand (min, median, max) ", (minimum(n), sort(n)[end ÷ 2 + 1], maximum(n)), " | e.g. ", coh[cns[1]][1])
try; FE.with_source(() -> FE._pan_only(FE._app(), false), a.id); println("FAIL: FVS not refused"); catch e; println("FVSjl refused: ", sprint(showerror, e)[1:70]); end
let P = ForestExplorer.PanEngine        # every engine the server can run is in the list the page shows (HBAD4P once sat outside the list's bracket)
    ids = Set(e.id for e in P.PAN_ENGINES); ids == Set(keys(P.ENGINE_PLUGIN)) || error("the engine list the page shows is not the engines the server runs: $(sort(collect(symdiff(ids, Set(keys(P.ENGINE_PLUGIN))))))")
    println("engines listed: ", join(sort(collect(ids)), ", "))
end
println("UNITS_SMOKE_DONE")
