# The stands of a county on the server's side, checked without a server (standmap g37_county_layers.py): the index and a county's layer are
# served from the counties' folder, nothing else is; a county's stand finds its cohorts in its county's file, read when asked for and kept for
# the last few counties; a stand of the areas in public/stands is looked up as before. Exit code 0 and COUNTY_STANDS_DONE: passed.
#   julia --project=apps/forest-explorer --threads=1 apps/forest-explorer/test/county_stands.jl
using ForestExplorer
const FE = ForestExplorer
import JSON3
fails = 0
check(name, ok, detail = "") = (println(ok ? "PASS " : "FAIL ", name, detail == "" ? "" : " — $detail"); ok || (global fails += 1))
dir = mktempdir(); was = FE.COUNTY_STANDS_DIR[]; FE.COUNTY_STANDS_DIR[] = dir
body(r) = String(copy(r.body))
r0 = FE._county_stands_file("index.json")
check("no folder's index: no county", r0.status == 200 && isempty(JSON3.read(body(r0)).counties))
geoids = [12003, 12023, 12047, 12121, 12125, 13001]
for g in geoids
    write(joinpath(dir, "$(g).geojson"), """{"type":"FeatureCollection","features":[{"type":"Feature","geometry":null,"properties":{"stand_id":$(g * 1_000_000 + 7),"county":"$(g)"}}]}""")
    write(joinpath(dir, "$(g)_cohorts.ae.json"), """{"fields":["sym","age","tph","qmd_cm","ht_m","cr"],"stands":{"$(g * 1_000_000 + 7)":[["PITA",20,500.0,15.0,12.0,0.4]],"$(g * 1_000_000 + 8)":[["_H",30,$(g).0,20.0,15.0,0.5]]},"records":{"$(g * 1_000_000 + 7)":{"age":41.5,"planted_chance":0.37},"$(g * 1_000_000 + 8)":{"planted_chance":0.0}}}""")
end
write(joinpath(dir, "index.json"), """{"id_step":1000000,"counties":[{"geoid":"12003","name":"Baker","state":"FL","bounds":[-82.5,30.1,-82.0,30.6],"stands":1}]}""")
r1 = FE._county_stands_file("index.json"); r2 = FE._county_stands_file("12003.geojson?x=1"); 
check("the index and a county's layer are served", r1.status == 200 && JSON3.read(body(r1)).counties[1].geoid == "12003" && r2.status == 200 && JSON3.read(body(r2)).features[1].properties.stand_id == 12003000007)
check("anything else is not found: another name, a path, a county without a layer, the cohorts file",
      all(f -> FE._county_stands_file(f).status == 404, ["../index.json", "12003.geojson.bak", "99999.geojson", "12003_cohorts.ae.json", "1200.geojson", "x/12003.geojson"]))
rows = FE._gen_rows("generative-ae", 12003000007)
check("a county's stand finds its cohorts in its county's file", rows !== nothing && String(rows[1][1]) == "PITA" && Float64(FE._gen_rows("generative-ae", 13001000008)[1][3]) == 13001.0)
check("a stand that is not in its county's file, a county without a file: nothing", FE._gen_rows("generative-ae", 12003000099) === nothing && FE._gen_rows("generative-ae", 12999000007) === nothing)
check("the other stands source has no county files", FE._gen_rows("generative", 12003000007) === nothing)
for g in geoids; FE._gen_rows("generative-ae", g * 1_000_000 + 7); end
check("the last few counties are kept, the older ones let go", length(FE._COUNTY_COHORTS) == FE.COUNTY_KEEP && sort(collect(keys(FE._COUNTY_COHORTS))) == sort(geoids[end - FE.COUNTY_KEEP + 1:end]) &&
      FE._gen_rows("generative-ae", 12003000007) !== nothing && length(FE._COUNTY_COHORTS) == FE.COUNTY_KEEP)
sleep(1.1); write(joinpath(dir, "13001_cohorts.ae.json"), """{"stands":{"13001000007":[["QUNI",9,1.0,2.0,3.0,0.1]]}}""")
check("a county's file that changed is read again", String(FE._gen_rows("generative-ae", 13001000007)[1][1]) == "QUNI" && FE._gen_rows("generative-ae", 13001000008) === nothing)
check("a stand of the areas beside the server's files is looked up as before", FE._gen_rows("generative-ae", 999_999) === get(FE._gen_cohorts("generative-ae"), 999_999, nothing))
g = FE.Aoi.geom_from_geojson("""{"type":"Polygon","coordinates":[[[-82.31,30.30],[-82.30,30.30],[-82.30,30.31],[-82.31,30.31],[-82.31,30.30]]]}""")
st = FE._gen_stand(12003000007, g, "generative-ae")
check("a county's stand as a plot of the engines: its id, its cohorts, its place", st.cn == "stand:12003000007" && st.cohorts !== nothing && st.cohorts[1]["sym"] == "PITA" && st.cohorts[1]["tph"] == 500.0 && st.acres > 0 && -83 < st.site.lon < -82)
check("a county's stand carries its age from the file's records; a stand without a record, a stand of another source: none",
      st.stand_age == 41.5 && st.planted_chance == 0.37 && FE._gen_age("generative-ae", 12003000008) === nothing && FE._gen_record("generative-ae", 12003000008, :planted_chance) == 0.0 &&
      FE._gen_record("generative", 12003000007, :planted_chance) === nothing && FE._gen_age("generative", 12003000007) === nothing && FE._gen_age("generative-ae", 999_999) === nothing &&
      FE._gen_age("generative-ae", 13001000007) === nothing)                                  # (that county's file was written again without records)
recs = FE.PanEngine._plot_records(["stand:1", "stand:2"], Dict("stand:1" => 3.0, "stand:2" => 4.0), nothing, Dict("stand:1" => Any[], "stand:2" => Any[]); stand_age = Dict("stand:1" => 41.5), planted_chance = Dict("stand:2" => 0.0))
check("the plot records give the engines the age and the chance of planted of the stands that have one", recs[1]["stand_age"] == 41.5 && !haskey(recs[2], "stand_age") && recs[2]["planted_chance"] == 0.0 && !haskey(recs[1], "planted_chance") && !haskey(FE.PanEngine._plot_records(["a"], Dict("a" => 1.0), nothing)[1], "stand_age"))
FE.COUNTY_STANDS_DIR[] = was
println("COUNTY_STANDS_DONE ", fails, " failed"); exit(fails == 0 ? 0 : 1)
