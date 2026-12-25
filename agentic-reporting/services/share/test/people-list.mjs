// The account files aren't on every machine that runs the tests, and without a list of names nothing goes to a model. So the tests bring a made-up one. NAMES_LIST is read at the first use of names.mjs.
import { join } from "node:path";
export const LIST = process.env.NAMES_LIST = join(import.meta.dirname, "people-list");
