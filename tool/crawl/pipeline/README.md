# Image crawl pipeline

Crawls images from Bing Images by keyword, downloads them, removes duplicates, builds contact sheets for visual review,
then names the kept images like `m01-pho-600g.jpg` into `../crawled/<category>/`.

```
pipeline/
  crawl.py           # code + HYPERPARAMETERS at the top of the file
  categories.json    # categories: queries, filter regexes, unit (g/ml). Git-ignored, local config
  requirements.txt   # Pillow
  work/<category>/   # generated: candidates.txt, top_5_no_include.txt, raw/, manifest.json, sheets/, labels.csv
```

## Setup (once)

```powershell
cd tool\crawl\pipeline
pip install -r requirements.txt
```

## HYPERPARAMETERS (top of `crawl.py`)

| Name                                      | Default                | Meaning                                                                                 |
| ----------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------- |
| `TARGET_COUNT`                            | 30                     | Final images per category (override with `--count`)                                     |
| `CANDIDATE_MULTIPLIER`                    | 1.6                    | Download extra (30 × 1.6 = 48 images) so bad ones can be rejected during review         |
| `MAX_CANDIDATE_URLS`                      | 400                    | Stop searching once this many candidate URLs were found                                 |
| `SAFESEARCH`                              | `"strict"`             | `strict` / `moderate` / `off`. Keep `strict`; otherwise results drift to adult content  |
| `MAX_PAGES_PER_QUERY`                     | 3                      | Result pages per query (about 35 images per page)                                       |
| `REQUEST_DELAY`                           | 1.5                    | Seconds between search requests. Raise it if Bing returns 0 results                     |
| `SEARCH_RETRIES`                          | 2                      | Retries when a search request fails or comes back empty                                 |
| `BAD_REGEX`                               | video, logo, poster... | Words in the title/URL that disqualify a result (each category can add `exclude_regex`) |
| `WORKERS`                                 | 12                     | Parallel download threads                                                               |
| `DOWNLOAD_TIMEOUT`                        | 12                     | Max seconds per image                                                                   |
| `MIN_BYTES` / `MIN_SIDE`                  | 8000 / 200             | Drop images that are too small (file size / shorter side in px)                         |
| `DEDUP` / `DEDUP_THRESHOLD`               | True / 5               | Drop near-duplicate images (perceptual hash). Lower threshold = stricter matching       |
| `SHEET_COLS`, `SHEET_ROWS`, `SHEET_THUMB` | 5, 4, 240              | Contact sheet layout used for review                                                    |
| `ID_PREFIX`, `ID_DIGITS`                  | `m`, 2                 | Id format: `m01`; set 3 digits for `m001`                                               |
| `OVERWRITE_OUTPUT`                        | False                  | False: refuse to write into an output folder that already has images                    |
| `OUTPUT_ROOT`                             | `../crawled`           | Where the named images are saved                                                        |

## Workflow

**1. List the available categories**

```powershell
python crawl.py list
```

**2. Crawl (search + download + contact sheets)**

```powershell
python crawl.py run pho
python crawl.py run all                 # every category
python crawl.py run pho --count 40      # 40 images instead of 30
```

You can also run the steps separately: `search`, `download`, `sheet`.
Output goes to `work/pho/`: downloaded images in `raw/` (named `c001.jpg`...), quick-look sheets in `sheets/sheet_1.jpg`...
(the yellow number on each cell is the number in the `cNNN` name).

**3. Review the images**

Open `work/<category>/sheets/` and pick the images that match the topic. Skip banners with text, images of several dishes,
combo or box shots, and so on.

**4. Fill in `work/<category>/labels.csv`**

One row per image you keep, in the order you want them numbered (m01, m02...). The `value` column is grams or ml
(the number only, no unit):

```
file,value
c003,600
c004,550
c010,700
```

This is the step you can hand to Claude: show Claude the contact sheets and let it pick the images and fill `labels.csv`.

**5. Export the named images**

```powershell
python crawl.py finalize pho
```

Produces `../crawled/pho/m01-pho-600g.jpg ...` plus `links.csv` (file name, source URL).

## Search analytics

When the `search` step finishes, it prints one table per category: a row per query and a TOTAL row.

```
  ┌─────────────────────────────────────────┬─────────┬───────────┬───────────┬────────────┬──────────┬──────────┐
  │ Query                                   │ Results │ Duplicate │ Other ext │ No include │ Excluded │ Accepted │
  ├─────────────────────────────────────────┼─────────┼───────────┼───────────┼────────────┼──────────┼──────────┤
  │ bún chả hà nội                          │     105 │         0 │         9 │         38 │       25 │       33 │
  │ bun cha vietnamese grilled pork noodles │      98 │        12 │         4 │         30 │       20 │       32 │
  ├─────────────────────────────────────────┼─────────┼───────────┼───────────┼────────────┼──────────┼──────────┤
  │ TOTAL                                   │     203 │        12 │        13 │         68 │       45 │       65 │
  └─────────────────────────────────────────┴─────────┴───────────┴───────────┴────────────┴──────────┴──────────┘
  Other extensions: .gif=9, (none)=3, .svg=1
```

| Line         | Counts results that...                                                                                                                                |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Results`    | were returned by Bing for the query (all pages)                                                                                                       |
| `Duplicate`  | were already collected for this category by an earlier query                                                                                          |
| `Other ext`  | have a URL that does not contain `.jpg`, `.jpeg`, `.png` or `.webp`; the breakdown lists the extension found in the URL (`(none)` means no extension) |
| `No include` | do not match the category's `include_regex` in the title or URL                                                                                       |
| `Excluded`   | match `BAD_REGEX` or the category's `exclude_regex` in the title or URL                                                                               |
| `Accepted`   | passed every check and were written to `candidates.txt`                                                                                               |

Each result is counted once, under the first rule it fails, checked in the order shown above. So the lines always add up to
`Results`. Use the numbers to tune a category:

- Large `No include`: the queries return off-topic images, or `include_regex` is too strict. Make the queries more
  specific or loosen the regex. The first 5 such results (title, then URL) are saved to
  `work/<category>/top_5_no_include.txt` so you can see what is being rejected (change the count with `NO_INCLUDE_SAMPLES`).
- Large `Excluded`: check that `exclude_regex` is not removing good images (for example a word that also appears
  in valid titles).
- Large `Other ext`: Bing is returning many GIF/SVG/extension-less URLs, so there are few usable candidates.
  Add more queries or put your own URLs in `extra_urls.txt`.

## Add a new category

Add a block to `categories.json`:

```jsonc
"banh_mi": {
  "folder": "banh_mi",            // folder inside OUTPUT_ROOT
  "name": "banh_mi",              // the name part of the file name
  "unit": "g",                    // g or ml
  "queries": ["bánh mì thịt", "banh mi vietnamese sandwich"],
  "include_regex": "bánh mì|banh mi",   // title/URL must match (case-insensitive)
  "exclude_regex": "pack|thùng"         // a title/URL matching this is dropped
}
```

(Remove the `//` comments in the real file; JSON does not allow them.)

Tip: the more specific `include_regex` is, the fewer junk images you get. Give several `queries` (in more than one language)
to collect enough images.

`categories.json` is listed in the repository `.gitignore`, so each person keeps their own copy locally.

## Troubleshooting

- **Search returns 0 or very few results:** Bing is rate limiting. Raise `REQUEST_DELAY` (3 to 5), wait a few minutes and run
  again, or run one category at a time instead of `all`.
- **Off-topic results (for example searching "bánh căn" returns bánh chưng and bánh canh):** Bing gives poor results to requests
  without cookies. The pipeline already opens a cookie session like a browser. If results are still off-topic, add more specific
  queries and tighten `include_regex`.
- **Still too few images after downloading:** add `queries`, raise `MAX_PAGES_PER_QUERY`, or raise `CANDIDATE_MULTIPLIER`.
- **Add image URLs by hand:** create `work/<category>/extra_urls.txt` (one URL per line) and run `download` again. These URLs are
  used first.
- **Too many near-identical images:** raise `DEDUP_THRESHOLD` to drop more of them; lower it to drop fewer.
- **Some images fail with 403:** the source site blocks automated downloads. They are skipped and replaced by other images.

## Notes

- Images from the web are copyrighted by their owners and many carry watermarks; `links.csv` records the source URL so you can
  trace them. Check the license before any public or commercial use.
- The grams/ml in file names are estimates made while reviewing the images, not measured values.
