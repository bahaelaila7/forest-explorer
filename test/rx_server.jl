# The server's side of the harvest prescriptions, checked without a server: the rules file is found, a plan's wish for the ownership map is seen,
# a polygon's owner class is read from the ownership raster (against counts given in OWNER_EXPECT, from Python), the plot records carry it, and
# the stands' logs merge. Exit code 0 and RX_SERVER_DONE: passed.
#   julia --project=apps/forest-explorer --threads=1 apps/forest-explorer/test/rx_server.jl
#   OWNER_EXPECT = "lon,lat,half-width in degrees,class;..." (optional: boxes and the class Python's count gives them)
using ForestExplorer
const FE = ForestExplorer
import JSON3
fails = 0
check(name, ok, detail = "") = (println(ok ? "PASS " : "FAIL ", name, detail == "" ? "" : " — $detail"); ok || (global fails += 1))
p = FE.PanEngine.rx_rules_path(); j = isfile(p) ? JSON3.read(read(p, String)) : nothing
check("the rules file of the Pan checkout", j !== nothing && j.format == "conv-harvest-rx/3" && length(j.owner_classes) == 7 && haskey(j.owner_classes, Symbol("timber investment")) && haskey(j.owner_classes, :unknown) &&
      all(c -> Set(keys(c.sets)) == Set([:harvest, :thinning]) && all(st -> haskey(st.areas, :l4) && haskey(st.areas, :site_class), values(c.sets)), values(j.owner_classes)), p)
plan(owner, kind = "rx_harvest") = Dict{String,Any}("cycles" => 2, "period" => 5, "actions" => Any[Dict{String,Any}("kind" => kind, "owner" => owner)])
check("a plan asks for the ownership map only with a harvest generator and owner map", FE._wants_owner_map(plan("map")) && !FE._wants_owner_map(plan("family")) && FE._wants_owner_map(plan("map", "bau_harvest")) &&
      !FE._wants_owner_map(plan("private", "bau_harvest")) && !FE._wants_owner_map(plan("map", "harvest")) &&
      !FE._wants_owner_map(nothing) && !FE._wants_owner_map(Dict{String,Any}("actions" => Any[])))
# a stand that is not harvestable (standmap G78: a riparian stand) runs without the plan's cutting, and the plan of the other stands is not changed
acts(ks...) = Dict{String,Any}("name" => "p", "cycles" => 4, "actions" => Any[Dict{String,Any}("kind" => k, "cycle" => 1) for k in ks])
full = acts("grow", "harvest", "thin", "plant", "bau_harvest", "rx_harvest", "land_use_change"); cut = FE._no_harvest_plan(full)
check("a stand that is not harvestable: the plan without its cutting; planting, growth and the loss of forest land stay; the plan itself is not changed",
      [a["kind"] for a in cut["actions"]] == ["grow", "plant", "land_use_change"] && length(full["actions"]) == 7 && cut["cycles"] == 4 && cut["name"] == "p" &&
      FE._no_harvest_plan(nothing) === nothing && FE._cuts(full) && !FE._cuts(cut) && !FE._cuts(nothing) && !FE._cuts(acts("grow", "plant")))
check("the stands the page marks not harvestable: `no_harvest` true only",
      FE._no_harvest_ids(JSON3.read("""[{"id":13221000007,"no_harvest":true},{"id":13221000008},{"id":13221000009,"no_harvest":false},{"id":-1,"no_harvest":1}]""")) == Set([13221000007]))
recs = FE.PanEngine._plot_records(["a", "b"], Dict("a" => 1.0, "b" => 2.0), nothing; stand = "7", owner = "corporate")
check("plot records carry the owner class, and none without one", all(r -> r["owner"] == "corporate" && r["stand"] == "7", recs) && !haskey(FE.PanEngine._plot_records(["a"], Dict("a" => 1.0), nothing)[1], "owner"))
box(lon, lat, d) = FE.Aoi.geom_from_geojson("""{"type":"Polygon","coordinates":[[[$(lon-d),$(lat-d)],[$(lon+d),$(lat-d)],[$(lon+d),$(lat+d)],[$(lon-d),$(lat+d)],[$(lon-d),$(lat-d)]]]}""")
recs2 = FE.PanEngine._plot_records(["a", "b"], Dict("a" => 1.0, "b" => 2.0), Dict("a" => (l4 = "8.3.5.65g", lon = -83.0, lat = 31.0, site_class = 5), "b" => (l4 = "8.3.5.65g", lon = -83.0, lat = 31.0, site_class = nothing)))
check("plot records carry the ground's site class where the map gives one, and none where it does not", recs2[1]["site_class"] == 5 && recs2[1]["l4"] == "8.3.5.65g" && !haskey(recs2[2], "site_class") && !haskey(recs[1], "site_class"))
let k = "test-twice", apps = Dict{String,Any}()
    r1 = FE._add_source!((id = k, n = 1), "first", apps); r2 = FE._add_source!((id = k, n = 2), "second", apps)
    check("a second source folder with an id already loaded is left out; the first stays", r1 && !r2 && apps[k].n == 1 && length(apps) == 1, (r1, r2))
end
if isfile(FE.SITE_TIF[])
    sc = FE._map_site(box(-83.25, 31.45, 0.02)); check("the site class of a box of south Georgia forest is a class 1 to 7", sc isa Int && 1 <= sc <= 7, sc)
    check("far outside the map: no site class", FE._map_site(box(-100.0, 45.0, 0.01)) === nothing)
else
    println("NOTE the site raster is not here (", FE.SITE_TIF[], "): the lookup is not checked")
    check("without the site raster the lookup gives nothing", FE._map_site(box(-83.25, 31.45, 0.02)) === nothing)
end
if isfile(FE.OWNER_TIF[])
    for s in split(get(ENV, "OWNER_EXPECT", ""), ';'; keepempty = false)
        lon, lat, d, want = split(s, ','); got = FE._map_owner(box(parse(Float64, lon), parse(Float64, lat), parse(Float64, d)))
        check("owner class of the box at $lon, $lat", got == want, "$got (Python: $want)")
    end
    check("far outside the map: unknown", FE._map_owner(box(-100.0, 45.0, 0.01)) == "unknown")
else
    println("NOTE the ownership map is not here (", FE.OWNER_TIF[], "): the lookup is not checked")
    check("without the map the lookup says so", try FE._map_owner(box(-82.3, 30.3, 0.01)); false catch e; occursin("ownership map", sprint(showerror, e)) end)
end
lg(sc) = JSON3.read(JSON3.write(Dict("generator" => "prescriptions", "kinds" => ["clearcut", "thinning", "partial", "other cut"], "replicates" => 2, "period" => 5, "area_acres" => 100.0 * sc, "units" => 4,
    "model" => Dict("region" => "GAFL"), "settings" => Dict("owner" => "map"), "acres_by_owner" => Dict("family" => 60.0 * sc, "corporate" => 40.0 * sc),
    "cycles" => [Dict("cycle" => 0, "acres_runs" => Dict("clearcut" => [10.0 * sc, 20.0 * sc], "thinning" => [0.0, 5.0], "partial" => [0.0, 0.0], "other cut" => [1.0, 1.0]),
                      "units" => Dict("clearcut" => 1.5, "thinning" => 0.5, "partial" => 0.0, "other cut" => 1.0))],
    "cut_by_rule" => Dict("F1" => Dict("acres" => 15.0 * sc, "units" => 1.5), "F9" => Dict("acres" => 1.0, "units" => 1.0)), "acres_by_rule_at_start" => Dict("F1" => 60.0 * sc, "F9" => 40.0 * sc))))
m = FE.PanEngine.bau_merge(Any[lg(1), lg(2), nothing]); c = m["cycles"][1]
check("the stands' prescription logs as one", m["generator"] == "prescriptions" && m["kinds"] == ["clearcut", "thinning", "partial", "other cut"] && m["area_acres"] == 300.0 && c["acres"]["clearcut"] == 45.0 &&
      c["acres_min"]["clearcut"] == 30.0 && c["acres_max"]["clearcut"] == 60.0 && c["acres"]["other cut"] == 2.0 && m["cut_by_rule"]["F1"]["acres"] == 45.0 && m["cut_by_rule"]["F9"]["units"] == 2.0 &&
      m["acres_by_rule_at_start"]["F1"] == 180.0 && m["acres_by_owner"] == Dict("family" => 180.0, "corporate" => 120.0))
old = JSON3.read(JSON3.write(Dict("replicates" => 1, "period" => 5, "area_acres" => 10.0, "units" => 1, "model" => Dict(), "settings" => Dict(),
    "cycles" => [Dict("cycle" => 0, "acres_runs" => Dict("clearcut" => [1.0], "thinning" => [2.0], "other cutting" => [0.0]), "units" => Dict("clearcut" => 1, "thinning" => 1, "other cutting" => 0))])))
o = FE.PanEngine.bau_merge(Any[old])
check("a survival-model log merges as before", o["generator"] == "survival model" && o["kinds"] == ["clearcut", "thinning", "other cutting"] && o["cycles"][1]["acres"]["thinning"] == 2.0 && !haskey(o, "cut_by_rule") &&
      FE.PanEngine.bau_merge(Any[nothing]) === nothing)
println("RX_SERVER_DONE ", fails, " failed"); exit(fails == 0 ? 0 : 1)
