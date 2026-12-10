export default {
  testEnvironment: 'jsdom',
  transform: {
    '^.+\\.(t|j)sx?$': '<rootDir>/jest.transform.cjs',
    '\\.html$': '<rootDir>/jest.raw.cjs',
  },
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    '^(.*\\.html)\\?raw$': '$1',
    '\\.(css|less|scss|sass)$': 'identity-obj-proxy',
  },
  // Node's own test runner covers these files (npm run test:node).
  testPathIgnorePatterns: ['/node_modules/', '/dist/', '\\.mjs$', '\\.cjs$'],
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
};
