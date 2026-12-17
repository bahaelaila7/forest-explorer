# HBAD4P from TreeMap's plots, checked without a server: the plots' stand tables are found and handed on with the crew's stand age and origin, a plot without
# a table is left out and said, the notes name TreeMap, and the other engines still start from the plots' own records. Needs standmap's g69 file.
#   julia --project=apps/forest-explorer --threads=1 apps/forest-explorer/test/treemap_tables.jl
using ForestExplorer, JSON3
const FE = ForestExplorer
bad = 0; check(n, ok, x = "") = (println(ok ? "PASS " : "FAIL ", n, " ", x); ok || (global bad += 1); nothing)
app = (cohorts = nothing, units = nothing)
T = FE._treemap_tables(); cns = sort(collect(keys(T.stands)))[1:3]; ask = [cns; "999"]
s = FE._source_start(app, "pan-hbad4p", ask)
check("the plots with a table start from it", s.cns == cns && all(!isempty(s.cohorts[c]) for c in cns) && Set(keys(s.cohorts[cns[1]][1])) == Set(["sym", "age", "tph", "qmd_cm", "ht_m", "cr"]))
check("a plot without one is left out and said", s.note !== nothing && occursin("1 of 4", s.note), s.note)
check("with the crew's stand age and origin", all(s.stand_age[c] == T.records[c].age for c in cns) && all(s.planted_chance[c] in (0.0, 1.0) for c in cns))
ba(c) = sum(r["tph"] / 2.47105 * 0.005454 * (r["qmd_cm"] / 2.54)^2 for r in s.cohorts[c]); check("stems and diameters in the engine's units", all(1 < ba(c) < 500 for c in cns), round.(ba.(cns); digits = 1))
w = FE._start_notes(s, [FE._GENERATED * ", state of 2022", "other"]); check("the notes name TreeMap", length(w) == 3 && startswith(w[2], "initial vegetation: TreeMap 2022") && endswith(w[2], ", started in 2022") && w[3] == "other", w[2])
b = FE._source_start(app, "pan-biomass", ask); check("Biomass Succession starts from the plots' own records", b.cns == ask && b.cohorts === nothing && FE._start_notes(b, ["x"]) == ["x"])
println(bad == 0 ? "TREEMAP_TABLES_DONE" : "TREEMAP_TABLES_FAILED $bad"); exit(bad == 0 ? 0 : 1)
