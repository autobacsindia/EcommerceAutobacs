# India places

`places.json`: every state / union territory, district and town a supplier's location is picked from. It ships with the code, so there is no production import and no extra database index.

| | |
|---|---|
| Source | Local Government Directory (LGD), Ministry of Panchayati Raj, Government of India: https://lgdirectory.gov.in |
| Data as of | 8 December 2026 |
| Copy used | Daily archive of the LGD downloads, https://github.com/ramSeraph/opendata (release `lgd-archive-extra1`, `*.Dec2026.7z`, files `*.08Dec2026.csv`) |
| Licence | Government Open Data License - India (GODL-India), as named by the public listings of this dataset. Reuse, including commercial, is allowed with attribution. |
| Attribution | Contains data from the Local Government Directory, Government of India, https://lgdirectory.gov.in, published under GODL-India. |

## What it covers

| Level | Count | From |
|---|---|---|
| States and union territories | 36 of 36 | LGD states |
| Districts | 790 of 790 | LGD districts |
| Towns and areas | 9,855 | LGD urban local bodies, sub-districts (taluk, tehsil, mandal), and Kerala's grama panchayats |

It is not every village or city neighbourhood in India. Outside Kerala, a place that is neither a town with its own local body nor a taluk is missing, and so are most areas inside big cities. 12 urban bodies have no district in the directory and are left out. Procurement adds a missing place on the supplier form (`models/SupplierPlace.js`).

`corrections.js` is ours: common English names (the directory says "Kataka" for Cuttack), old names people search by (Calicut), and the pairs of names that look like one place but are two.

## Refresh it

Download `states`, `districts`, `subdistricts`, `urban_local_bodies`, `statewise_ulbs_coverage` and `pri_local_bodies` as `<name>.csv` into one folder, set `SOURCE_DATE` in the script, then:

```
node scripts/build-india-places.js <folder>            # counts only
node scripts/build-india-places.js <folder> --write    # writes places.json
npx jest tests/indiaPlaces.test.js
```

One district is one line, so the diff shows what changed. Suppliers keep the names they were saved with (`Supplier.location` is a copy).
