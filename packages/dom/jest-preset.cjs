'use strict';
const path = require('node:path');
const dist = (file) => path.join(__dirname, 'dist', file);
exports.testEnvironment = '@ctrl/dom-jest-environment';
exports.moduleNameMapper = {
  '^@testing-library/dom$': dist('testing-library/index.cjs'),
  '^@testing-library/react$': dist('react/index.cjs'),
  '^@testing-library/react/pure(?:\\.js)?$': dist('react/pure.cjs'),
  '^@testing-library/react/dont-cleanup-after-each(?:\\.js)?$': dist('react/dont-cleanup-after-each.cjs'),
  '^@testing-library/user-event$': dist('user-event/index.cjs'),
  '^@testing-library/jest-dom$': dist('jest-dom/index.cjs'),
  '^@testing-library/jest-dom/jest-globals$': dist('jest-dom/jest-globals.cjs'),
  '^@testing-library/jest-dom/matchers$': dist('jest-dom/matchers.cjs'),
};
