# OMM fixtures

Downloaded from CelesTrak (`gp.php`) on 2026-12-30, line ends normalised to LF.

- `stations.csv`, `stations.tle`: `GROUP=stations`, the same data update in
  both forms. The CSV has 17 objects, the TLE file 11: the other six have
  catalog numbers from 100000 on, which the TLE format cannot carry.
- `last-30-days.csv`: header and first 12 rows of `GROUP=last-30-days`, all
  with 6-digit catalog numbers. `FORMAT=tle` answers 404 for this group.
