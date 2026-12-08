import { createWindow, type Window } from "@ctrl/dom";
import { DOM_MODULES } from "@ctrl/dom/internal";
import { getRole } from "@ctrl/dom/aria";
import { render } from "@ctrl/dom/react";
import { screen } from "@ctrl/dom/testing-library";
import userEvent from "@ctrl/dom/user-event";
import * as matchers from "@ctrl/dom/jest-dom/matchers";
import * as preset from "@ctrl/dom/jest-preset";

export { createWindow, DOM_MODULES, getRole, render, screen, userEvent, matchers, preset, type Window };
