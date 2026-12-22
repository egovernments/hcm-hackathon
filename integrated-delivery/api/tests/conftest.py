import os

# Tests always run on the synthetic sample, whatever a local .env says. They never touch the sandbox.
os.environ["DATA_SOURCE"] = "sample"
os.environ["HCM_WRITE"] = "0"
