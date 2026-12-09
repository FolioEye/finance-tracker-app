"""FINTRACK-88-AC3 at the API layer: a refresh token captured before sign-out
is rejected afterwards.

FINTRACK-14 already proves logout writes the jti to the denylist
(test_login_logout_api.py) and FINTRACK-60 proves /refresh reads it. Nothing
proved the two together through HTTP -- the exact path the FINTRACK-88 bug
exploited -- so this pins it. The browser half of FINTRACK-88 lives in
apps/web (vitest + e2e/sign-out.spec.ts); binding the .feature file's steps
is the QA Lead stage's job, so this module deliberately does not call
scenarios().

Cookies are passed explicitly, same reason as test_refresh_api.py: the
cookie is issued Secure and the TestClient jar may withhold it from
http://testserver.
"""
from __future__ import annotations

import uuid

_PASSWORD = "StrongPass1"


def _register_and_capture_cookie(client) -> str:
    email = f"signout-{uuid.uuid4().hex[:8]}@example.com"
    resp = client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": _PASSWORD, "confirm_password": _PASSWORD},
    )
    assert resp.status_code == 201, resp.text
    cookie = resp.cookies.get("refresh_token")
    assert cookie, "register should set a refresh_token cookie"
    return cookie


def test_refresh_token_captured_before_sign_out_is_rejected_after(client) -> None:
    captured = _register_and_capture_cookie(client)

    logout_resp = client.post("/api/v1/auth/logout", cookies={"refresh_token": captured})
    assert logout_resp.status_code == 200

    replay = client.post("/api/v1/auth/refresh", cookies={"refresh_token": captured})

    assert replay.status_code == 401
    assert "access_token" not in replay.text
    assert "refresh_token=" not in replay.headers.get("set-cookie", "")


def test_logout_deletes_the_cookie_the_browser_holds(client) -> None:
    captured = _register_and_capture_cookie(client)

    logout_resp = client.post("/api/v1/auth/logout", cookies={"refresh_token": captured})

    set_cookie = logout_resp.headers.get("set-cookie", "")
    assert set_cookie.startswith("refresh_token=")
    # A deleting Set-Cookie: empty value and an immediate expiry.
    assert 'refresh_token=""' in set_cookie or "refresh_token=;" in set_cookie
    assert "Max-Age=0" in set_cookie
    assert "Path=/api/v1/auth" in set_cookie


def test_logout_with_an_already_rotated_token_still_succeeds(client) -> None:
    """Sign-out after a refresh rotated the cookie (FINTRACK-88-AC6's server
    side): the newest token is the one the browser sends, and both the old
    and the new token are unusable afterwards."""
    original = _register_and_capture_cookie(client)

    rotated_resp = client.post("/api/v1/auth/refresh", cookies={"refresh_token": original})
    assert rotated_resp.status_code == 200, rotated_resp.text
    rotated = rotated_resp.cookies.get("refresh_token")
    assert rotated and rotated != original

    assert client.post("/api/v1/auth/logout", cookies={"refresh_token": rotated}).status_code == 200

    for token in (original, rotated):
        assert client.post("/api/v1/auth/refresh", cookies={"refresh_token": token}).status_code == 401
