import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import * as stubs from "./uiStubs.jsx";

// The DIGIT bundle needs a real browser (canvas, layout), so tests use plain stand-ins.
vi.mock("../ui", () => stubs);

// jsdom has no layout, so scrolling does nothing.
Element.prototype.scrollIntoView = () => {};

afterEach(cleanup);
