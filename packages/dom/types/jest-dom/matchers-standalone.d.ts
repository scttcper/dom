// Adapted from @testing-library/jest-dom@7.0.1 types/matchers-standalone.d.ts (MIT) for ESM + CJS.
// https://github.com/testing-library/jest-dom/blob/v7.0.1/types/matchers-standalone.d.ts
import { type TestingLibraryMatchers as _TLM } from "./matchers.js";

interface MatcherReturnType {
  pass: boolean;
  message: () => string;
}

interface OverloadedMatchers {
  toHaveClass(expected: any, ...rest: string[]): MatcherReturnType;
  toHaveClass(expected: any, className: string, options?: { exact: boolean }): MatcherReturnType;
}

export type MatchersStandalone = {
  [T in keyof _TLM<any, void>]: (expected: any, ...rest: Parameters<_TLM<any, void>[T]>) => MatcherReturnType;
} & OverloadedMatchers;

export type TestingLibraryMatchers<E, R> = _TLM<E, R>;

export declare const toBeInTheDOM: MatchersStandalone["toBeInTheDOM"];
export declare const toBeInTheDocument: MatchersStandalone["toBeInTheDocument"];
export declare const toBeEmpty: MatchersStandalone["toBeEmpty"];
export declare const toBeEmptyDOMElement: MatchersStandalone["toBeEmptyDOMElement"];
export declare const toContainElement: MatchersStandalone["toContainElement"];
export declare const toContainHTML: MatchersStandalone["toContainHTML"];
export declare const toHaveFocus: MatchersStandalone["toHaveFocus"];
export declare const toAppearBefore: MatchersStandalone["toAppearBefore"];
export declare const toAppearAfter: MatchersStandalone["toAppearAfter"];
export declare const toHaveTextContent: MatchersStandalone["toHaveTextContent"];
export declare const toHaveAttribute: MatchersStandalone["toHaveAttribute"];
export declare const toHaveClass: MatchersStandalone["toHaveClass"];
export declare const toHaveValue: MatchersStandalone["toHaveValue"];
export declare const toHaveDisplayValue: MatchersStandalone["toHaveDisplayValue"];
export declare const toHaveFormValues: MatchersStandalone["toHaveFormValues"];
export declare const toHaveSelection: MatchersStandalone["toHaveSelection"];
export declare const toHaveAccessibleDescription: MatchersStandalone["toHaveAccessibleDescription"];
export declare const toHaveAccessibleErrorMessage: MatchersStandalone["toHaveAccessibleErrorMessage"];
export declare const toHaveRole: MatchersStandalone["toHaveRole"];
export declare const toHaveAccessibleName: MatchersStandalone["toHaveAccessibleName"];
export declare const toHaveDescription: MatchersStandalone["toHaveDescription"];
export declare const toHaveErrorMessage: MatchersStandalone["toHaveErrorMessage"];
export declare const toHaveStyle: MatchersStandalone["toHaveStyle"];
export declare const toBeVisible: MatchersStandalone["toBeVisible"];
export declare const toBeDisabled: MatchersStandalone["toBeDisabled"];
export declare const toBeEnabled: MatchersStandalone["toBeEnabled"];
export declare const toBeRequired: MatchersStandalone["toBeRequired"];
export declare const toBeInvalid: MatchersStandalone["toBeInvalid"];
export declare const toBeValid: MatchersStandalone["toBeValid"];
export declare const toBeChecked: MatchersStandalone["toBeChecked"];
export declare const toBePartiallyChecked: MatchersStandalone["toBePartiallyChecked"];
export declare const toBePressed: MatchersStandalone["toBePressed"];
export declare const toBePartiallyPressed: MatchersStandalone["toBePartiallyPressed"];
export declare const toContainAnyByAltText: MatchersStandalone["toContainAnyByAltText"];
export declare const toContainOneByAltText: MatchersStandalone["toContainOneByAltText"];
export declare const toContainAnyByDisplayValue: MatchersStandalone["toContainAnyByDisplayValue"];
export declare const toContainOneByDisplayValue: MatchersStandalone["toContainOneByDisplayValue"];
export declare const toContainAnyByLabelText: MatchersStandalone["toContainAnyByLabelText"];
export declare const toContainOneByLabelText: MatchersStandalone["toContainOneByLabelText"];
export declare const toContainAnyByPlaceholderText: MatchersStandalone["toContainAnyByPlaceholderText"];
export declare const toContainOneByPlaceholderText: MatchersStandalone["toContainOneByPlaceholderText"];
export declare const toContainAnyByRole: MatchersStandalone["toContainAnyByRole"];
export declare const toContainOneByRole: MatchersStandalone["toContainOneByRole"];
export declare const toContainAnyByTestId: MatchersStandalone["toContainAnyByTestId"];
export declare const toContainOneByTestId: MatchersStandalone["toContainOneByTestId"];
export declare const toContainAnyByText: MatchersStandalone["toContainAnyByText"];
export declare const toContainOneByText: MatchersStandalone["toContainOneByText"];
export declare const toContainAnyByTitle: MatchersStandalone["toContainAnyByTitle"];
export declare const toContainOneByTitle: MatchersStandalone["toContainOneByTitle"];
export declare const toMatchAriaSnapshot: MatchersStandalone["toMatchAriaSnapshot"];
