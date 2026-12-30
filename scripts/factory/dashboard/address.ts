/** Only tests use another port. */
export const DASHBOARD_PORT = Number(
  process.env["FACTORY_TEST_DASHBOARD_PORT"] ?? 4747,
);
export const DASHBOARD_URL = `http://localhost:${DASHBOARD_PORT}`;
