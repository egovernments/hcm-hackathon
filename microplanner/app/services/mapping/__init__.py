"""What the columns and values of an uploaded sheet mean, and its clean rows (docs/database.md, Ch 3-5).

* ``matching``: the rules, without AI or database: header row, column and value matching, who wins
* ``clean_rows``: raw rows -> kept rows with clean values, or skipped with a reason (moment B)
* ``ai``: the two questions we ask Claude
* ``propose``: proposes a mapping for the stored sheets (AI first, code as the quiet check)
* ``commands``: what the user does: change or tick a column or value, confirm or ignore a sheet
* ``queries``: what the mapping screen shows
* ``sheets``: shared by the ones above: sheets in use, clean rows, value counts, what is still open
* ``issues``: the problems a mapping can cause, raised and closed
* ``personal_data``: hides personal cells before the mapping, removes them with it, and brings them
  back after a wrong mark
"""
