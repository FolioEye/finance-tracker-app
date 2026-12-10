# FINTRACK-88 — Sign out must end the session (revoke refresh token, clear cookie and cached data)
# Epic: EP-01 Authentication | Type: Bug (High, security) | Story points: 3 | Priority: MoSCoW Must
# Follow-up to FINTRACK-14 (logout endpoint) and FINTRACK-60 (silent refresh on page load)
# Acceptance criteria: FINTRACK-88-AC1 .. FINTRACK-88-AC7
# Scenario mix (9 total): 1 happy, 2 negative, 3 security (one also edge), 2 edge, 1 e2e/CI
# Out of scope: "sign out everywhere"; signing out other tabs that are already open.

Feature: Sign out ends the session
  As a FinTrack user on a shared computer
  I want Sign out to revoke my refresh token, delete the cookie and clear cached data
  So that the next person using this browser cannot open my finances

  Background:
    Given the API exposes POST /api/v1/auth/logout and POST /api/v1/auth/refresh
    And the access token is held in memory only
    And a successful login sets a 7-day httpOnly refresh_token cookie

  # AC-id: FINTRACK-88-AC1, FINTRACK-88-AC2
  @FINTRACK-88-AC1 @FINTRACK-88-AC2 @happy
  Scenario: Signing out revokes the refresh token and /dashboard then requires sign-in
    Given I am signed in and viewing /dashboard
    When I click "Sign out"
    Then the web app should call POST /api/v1/auth/logout
    And the response should be successful
    And the refresh_token cookie should be deleted from the browser
    And I should see the sign-in page
    When I open /dashboard without signing in
    Then I should be redirected to /login
    And no financial data should be rendered
    And POST /api/v1/auth/refresh should not return 200 for this browser

  # AC-id: FINTRACK-88-AC4
  @FINTRACK-88-AC4 @negative
  Scenario: Logout call fails with a server error, so the user is told they may still be signed in
    Given I am signed in and viewing /dashboard
    And POST /api/v1/auth/logout will respond 500
    When I click "Sign out"
    Then I should see the message "Sign out failed. You may still be signed in. Please try again."
    And I should not be shown the sign-in page as if sign-out succeeded
    And the "Sign out" action should remain available so I can retry
    And the in-memory session should not be reported as ended

  # AC-id: FINTRACK-88-AC4
  @FINTRACK-88-AC4 @negative
  Scenario: Logout call cannot reach the network, so retry is offered and later succeeds
    Given I am signed in and viewing /dashboard
    And the network request to POST /api/v1/auth/logout fails to connect
    When I click "Sign out"
    Then I should see the message "Sign out failed. You may still be signed in. Please try again."
    When the network recovers and I click "Sign out" again
    Then POST /api/v1/auth/logout should be called again and succeed
    And I should see the sign-in page

  # AC-id: FINTRACK-88-AC3
  @FINTRACK-88-AC3 @security
  Scenario: A refresh token captured before sign-out is rejected afterwards
    Given I am signed in and an attacker has copied my refresh_token cookie value
    When I click "Sign out" and the logout call succeeds
    And the attacker sends POST /api/v1/auth/refresh with the copied refresh_token cookie
    Then the response should be 401 Unauthorized
    And no new access token should be issued
    And no new refresh_token cookie should be set

  # AC-id: FINTRACK-88-AC5
  @FINTRACK-88-AC5 @security
  Scenario: Cached financial data is cleared so the next user of the same tab cannot see it
    Given I am signed in and the dashboard, transactions and alerts data are cached in React Query
    When I click "Sign out" and the logout call succeeds
    And a different user signs in on the same tab and opens /dashboard
    Then no data belonging to the previous user should be shown, not even momentarily
    And the React Query cache should contain no entries from the previous session

  # AC-id: FINTRACK-88-AC6
  @FINTRACK-88-AC6 @security @edge
  Scenario: A refresh already in flight when the user signs out does not restore the session
    Given I am signed in and a POST /api/v1/auth/refresh request is in flight
    When I click "Sign out" before that refresh response arrives
    And the in-flight refresh later resolves with a new access token
    Then the new access token should be discarded
    And the in-memory session should remain empty
    And I should remain on the sign-in page
    And opening /dashboard should redirect me to /login

  # AC-id: FINTRACK-88-AC1, FINTRACK-88-AC2
  @FINTRACK-88-AC1 @FINTRACK-88-AC2 @edge
  Scenario: Signing out when the access token has already expired still revokes the cookie
    Given I am signed in and my 15 minute access token has expired
    When I click "Sign out"
    Then POST /api/v1/auth/logout should still be called with the refresh_token cookie
    And the refresh_token cookie should be deleted
    And I should see the sign-in page

  # AC-id: FINTRACK-88-AC1, FINTRACK-88-AC4
  @FINTRACK-88-AC1 @FINTRACK-88-AC4 @edge
  Scenario: Double-clicking Sign out sends one logout call and does not show a false failure
    Given I am signed in and viewing /dashboard
    When I double-click "Sign out" quickly
    Then POST /api/v1/auth/logout should be called exactly once
    And I should see the sign-in page
    And I should not see a sign-out failure message

  # AC-id: FINTRACK-88-AC7
  @FINTRACK-88-AC7 @e2e
  Scenario: Browser test covers sign out then opening /dashboard and runs in CI
    Given the Playwright suite in apps/web/e2e contains a sign-out test
    When the CI pipeline runs the end-to-end tests
    Then the test should sign in, click "Sign out", then open /dashboard
    And the test should assert the URL is /login and no financial data is visible
    And the test should fail if the web app stops calling POST /api/v1/auth/logout
    And the test result should appear in the CI run
