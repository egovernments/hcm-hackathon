import os

# Must be set before `app.config` is imported anywhere, so tests never create or touch a file database.
os.environ["DB_PATH"] = ":memory:"
