import hmac
import os
import re
import secrets
import sqlite3
import threading
from functools import wraps
from typing import Any, Callable, Optional
from urllib.parse import urlparse

from flask import Flask, g, jsonify, request
from flask_socketio import SocketIO, emit, join_room
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from werkzeug.security import check_password_hash, generate_password_hash

import db

ALLOWED_CATEGORIES = {
    "Academic",
    "Facilities & Housing",
    "IT & Network",
    "Financial Aid",
    "Campus Safety",
    "Administrative",
}
ALLOWED_PRIORITIES = {"Low", "Medium", "High", "Urgent"}
ALLOWED_STATUSES = {"Pending", "In Progress", "Resolved"}
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
TOKEN_MAX_AGE_SECONDS = 60 * 60 * 24  # 24 hours

SECRET_KEY = os.environ.get("FLASK_SECRET_KEY") or secrets.token_hex(32)
token_serializer = URLSafeTimedSerializer(SECRET_KEY, salt="campusvoice-auth-v1")


def get_env_admin_passcode() -> str:
    return os.environ.get("ADMIN_PASSCODE", "").strip()


def is_allowed_origin(origin: Optional[str], environ: dict[str, Any]) -> bool:
    if not origin:
        return True
    parsed = urlparse(origin)
    host = parsed.netloc
    expected_hosts = {
        environ.get("HTTP_HOST", "").split(",")[0].strip(),
        environ.get("HTTP_X_FORWARDED_HOST", "").split(",")[0].strip(),
        "localhost:3000",
        "127.0.0.1:3000",
    }
    app_url = os.environ.get("APP_URL", "").strip()
    if app_url:
        expected_hosts.add(urlparse(app_url).netloc)
    return host in {h for h in expected_hosts if h}


app = Flask(__name__)
app.config["SECRET_KEY"] = SECRET_KEY

socketio = SocketIO(
    app,
    cors_allowed_origins=is_allowed_origin,
    async_mode="threading",
    ping_interval=15,
    ping_timeout=10,
    logger=False,
    engineio_logger=False,
)

# Thread-safe mapping of active Socket.IO session IDs -> authenticated user info
_socket_users_lock = threading.Lock()
_socket_users: dict[str, dict[str, Any]] = {}


def issue_token(user: dict[str, Any]) -> str:
    return token_serializer.dumps({"uid": user["id"], "role": user["role"]})


def verify_token(token: Optional[str]) -> Optional[dict[str, Any]]:
    if not token or not isinstance(token, str):
        return None
    try:
        payload = token_serializer.loads(token, max_age=TOKEN_MAX_AGE_SECONDS)
    except (BadSignature, SignatureExpired):
        return None
    uid = payload.get("uid")
    role = payload.get("role")
    if not isinstance(uid, int) or role not in ("student", "admin"):
        return None
    user = fetch_user_by_id(uid)
    if not user or user["role"] != role:
        return None
    return user


def serialize_user(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "full_name": row["full_name"],
        "email": row["email"],
        "student_id": row["student_id"],
        "department": row["department"] or "",
        "role": row["role"],
        "created_at": row["created_at"],
    }


def fetch_user_by_id(user_id: int) -> Optional[dict[str, Any]]:
    conn = db.get_connection()
    try:
        row = conn.execute(
            "SELECT id, full_name, email, student_id, department, role, created_at FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
        return serialize_user(row) if row else None
    finally:
        conn.close()


def has_claimed_admin() -> bool:
    conn = db.get_connection()
    try:
        row = conn.execute(
            "SELECT 1 FROM users WHERE role = 'admin' LIMIT 1"
        ).fetchone()
        return row is not None
    finally:
        conn.close()


def extract_bearer_token() -> Optional[str]:
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        return None
    return auth_header[7:].strip()


def require_auth(required_role: Optional[str] = None) -> Callable:
    def decorator(fn: Callable) -> Callable:
        @wraps(fn)
        def wrapper(*args: Any, **kwargs: Any) -> Any:
            token = extract_bearer_token()
            user = verify_token(token)
            if not user:
                return jsonify({"error": "Authentication required."}), 401
            if required_role and user["role"] != required_role:
                return jsonify({"error": "Forbidden: insufficient permissions."}), 403
            g.current_user = user
            return fn(*args, **kwargs)

        return wrapper

    return decorator


@app.get("/api/health")
def health_check() -> Any:
    return jsonify({"ok": True, "backend": "flask-socketio", "sqlite": "connected"})


@app.get("/api/auth/admin-status")
def admin_status() -> Any:
    return jsonify(
        {
            "env_passcode_configured": bool(get_env_admin_passcode()),
            "admin_claimed": has_claimed_admin(),
        }
    )


@app.post("/api/auth/admin-claim")
def admin_claim() -> Any:
    if get_env_admin_passcode():
        return (
            jsonify(
                {
                    "error": "Administrator passcode is configured via environment variables. Please sign in with the configured passcode."
                }
            ),
            403,
        )

    data = request.get_json(silent=True) or {}
    full_name = str(data.get("full_name", "")).strip() or "University Administrator"
    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))

    if not EMAIL_RE.match(email):
        return jsonify({"error": "Please enter a valid administrator email address."}), 400
    if len(password) < 8:
        return jsonify({"error": "Administrator password must be at least 8 characters."}), 400
    if len(full_name) < 2 or len(full_name) > 100:
        return jsonify({"error": "Full name must be between 2 and 100 characters."}), 400

    conn = db.get_connection()
    try:
        conn.execute("BEGIN IMMEDIATE")
        existing_admin = conn.execute(
            "SELECT id FROM users WHERE role = 'admin' LIMIT 1"
        ).fetchone()
        if existing_admin:
            conn.execute("ROLLBACK")
            return jsonify({"error": "An administrator account has already been claimed."}), 409

        existing_email = conn.execute(
            "SELECT id FROM users WHERE email = ?", (email,)
        ).fetchone()
        if existing_email:
            conn.execute("ROLLBACK")
            return jsonify({"error": "This email address is already registered."}), 409

        now = db.utc_now_iso()
        password_hash = generate_password_hash(password)
        cursor = conn.execute(
            """
            INSERT INTO users (full_name, email, student_id, department, password_hash, role, created_at)
            VALUES (?, ?, NULL, 'Office of Student Affairs', ?, 'admin', ?)
            """,
            (full_name, email, password_hash, now),
        )
        admin_id = int(cursor.lastrowid)
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()

    user = fetch_user_by_id(admin_id)
    assert user is not None
    token = issue_token(user)
    return jsonify({"token": token, "user": user}), 201


@app.post("/api/auth/admin-login")
def admin_login() -> Any:
    data = request.get_json(silent=True) or {}
    env_passcode = get_env_admin_passcode()
    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))

    if env_passcode:
        if not hmac.compare_digest(password, env_passcode):
            return jsonify({"error": "Invalid administrator passcode."}), 401

        conn = db.get_connection()
        try:
            conn.execute("BEGIN IMMEDIATE")
            admin_row = conn.execute(
                "SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1"
            ).fetchone()
            if admin_row:
                admin_id = int(admin_row["id"])
            else:
                now = db.utc_now_iso()
                cursor = conn.execute(
                    """
                    INSERT INTO users (full_name, email, student_id, department, password_hash, role, created_at)
                    VALUES (?, ?, NULL, 'Office of Student Affairs', ?, 'admin', ?)
                    """,
                    (
                        "Main University Administrator",
                        email if EMAIL_RE.match(email) else "admin@university.edu",
                        generate_password_hash(secrets.token_hex(24)),
                        now,
                    ),
                )
                admin_id = int(cursor.lastrowid)
            conn.execute("COMMIT")
        except Exception:
            conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

        user = fetch_user_by_id(admin_id)
        assert user is not None
        return jsonify({"token": issue_token(user), "user": user})

    if not EMAIL_RE.match(email) or not password:
        return jsonify({"error": "Email and password are required."}), 400

    conn = db.get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM users WHERE email = ? AND role = 'admin'",
            (email,),
        ).fetchone()
    finally:
        conn.close()

    if not row or not check_password_hash(row["password_hash"], password):
        return jsonify({"error": "Invalid administrator email or password."}), 401

    user = serialize_user(row)
    return jsonify({"token": issue_token(user), "user": user})


@app.post("/api/auth/student-register")
def student_register() -> Any:
    data = request.get_json(silent=True) or {}
    full_name = str(data.get("full_name", "")).strip()
    student_id = str(data.get("student_id", "")).strip().upper()
    email = str(data.get("email", "")).strip().lower()
    department = str(data.get("department", "")).strip()
    password = str(data.get("password", ""))

    if len(full_name) < 2 or len(full_name) > 100:
        return jsonify({"error": "Full name must be between 2 and 100 characters."}), 400
    if len(student_id) < 3 or len(student_id) > 32:
        return jsonify({"error": "University Student ID must be between 3 and 32 characters."}), 400
    if not EMAIL_RE.match(email):
        return jsonify({"error": "Please provide a valid university email address."}), 400
    if len(department) < 2 or len(department) > 80:
        return jsonify({"error": "Department / Faculty is required."}), 400
    if len(password) < 6:
        return jsonify({"error": "Password must be at least 6 characters."}), 400

    conn = db.get_connection()
    try:
        conn.execute("BEGIN IMMEDIATE")
        dup_email = conn.execute(
            "SELECT id FROM users WHERE email = ?", (email,)
        ).fetchone()
        if dup_email:
            conn.execute("ROLLBACK")
            return jsonify({"error": "An account with this email already exists."}), 409

        dup_sid = conn.execute(
            "SELECT id FROM users WHERE student_id = ?", (student_id,)
        ).fetchone()
        if dup_sid:
            conn.execute("ROLLBACK")
            return jsonify({"error": "This University Student ID is already registered."}), 409

        now = db.utc_now_iso()
        password_hash = generate_password_hash(password)
        cursor = conn.execute(
            """
            INSERT INTO users (full_name, email, student_id, department, password_hash, role, created_at)
            VALUES (?, ?, ?, ?, ?, 'student', ?)
            """,
            (full_name, email, student_id, department, password_hash, now),
        )
        user_id = int(cursor.lastrowid)
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()

    user = fetch_user_by_id(user_id)
    assert user is not None
    return jsonify({"token": issue_token(user), "user": user}), 201


@app.post("/api/auth/student-login")
def student_login() -> Any:
    data = request.get_json(silent=True) or {}
    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))

    if not email or not password:
        return jsonify({"error": "Email and password are required."}), 400

    conn = db.get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM users WHERE email = ? AND role = 'student'",
            (email,),
        ).fetchone()
    finally:
        conn.close()

    if not row or not check_password_hash(row["password_hash"], password):
        return jsonify({"error": "Invalid student email or password."}), 401

    user = serialize_user(row)
    return jsonify({"token": issue_token(user), "user": user})


@app.get("/api/auth/me")
@require_auth()
def auth_me() -> Any:
    return jsonify({"user": g.current_user})


@app.get("/api/complaints")
@require_auth()
def get_complaints() -> Any:
    user = g.current_user
    since = request.args.get("since", "").strip() or None
    server_time = db.utc_now_iso()

    if user["role"] == "admin":
        complaints = db.list_complaints(since=since)
        stats = db.get_complaint_stats()
    else:
        complaints = db.list_complaints(student_id=user["id"], since=since)
        stats = db.get_complaint_stats(student_id=user["id"])

    return jsonify(
        {
            "complaints": complaints,
            "stats": stats,
            "server_time": server_time,
        }
    )


@app.post("/api/complaints")
@require_auth("student")
def submit_complaint() -> Any:
    user = g.current_user
    data = request.get_json(silent=True) or {}

    title = str(data.get("title", "")).strip()
    category = str(data.get("category", "")).strip()
    priority = str(data.get("priority", "Medium")).strip()
    location = str(data.get("location", "")).strip()
    description = str(data.get("description", "")).strip()

    if len(title) < 5 or len(title) > 140:
        return jsonify({"error": "Complaint subject must be between 5 and 140 characters."}), 400
    if category not in ALLOWED_CATEGORIES:
        return jsonify({"error": "Please select a valid complaint category."}), 400
    if priority not in ALLOWED_PRIORITIES:
        return jsonify({"error": "Please select a valid priority level."}), 400
    if len(location) > 120:
        return jsonify({"error": "Location cannot exceed 120 characters."}), 400
    if len(description) < 15 or len(description) > 3000:
        return jsonify({"error": "Detailed description must be between 15 and 3000 characters."}), 400

    # Step 1-3: Persist permanently in SQLite and generate unique complaint ID inside transaction
    complaint = db.create_complaint(
        student_id=user["id"],
        student_name=user["full_name"],
        title=title,
        category=category,
        priority=priority,
        location=location,
        description=description,
    )

    # Step 4: Emit real-time event ONLY after SQLite transaction commits cleanly
    admin_stats = db.get_complaint_stats()
    student_stats = db.get_complaint_stats(student_id=user["id"])

    socketio.emit(
        "new_complaint",
        {
            "complaint": complaint,
            "stats": admin_stats,
            "server_time": complaint["updated_at"],
        },
        to="admins",
    )
    socketio.emit(
        "student_complaint_created",
        {
            "complaint": complaint,
            "stats": student_stats,
            "server_time": complaint["updated_at"],
        },
        to=f"student:{user['id']}",
    )

    return jsonify({"complaint": complaint, "stats": student_stats}), 201


@app.patch("/api/complaints/<int:complaint_id>/status")
@require_auth("admin")
def change_complaint_status(complaint_id: int) -> Any:
    user = g.current_user
    data = request.get_json(silent=True) or {}

    new_status = str(data.get("status", "")).strip()
    admin_note = str(data.get("admin_note", "")).strip()

    if new_status not in ALLOWED_STATUSES:
        return jsonify({"error": "Invalid status. Must be Pending, In Progress, or Resolved."}), 400
    if len(admin_note) > 1500:
        return jsonify({"error": "Administrator note cannot exceed 1500 characters."}), 400

    updated = db.update_complaint_status(
        complaint_id=complaint_id,
        new_status=new_status,
        admin_note=admin_note,
        admin_name=user["full_name"],
    )
    if not updated:
        return jsonify({"error": "Complaint not found."}), 404

    # Emit ONLY after SQLite update transaction succeeds
    admin_stats = db.get_complaint_stats()
    student_stats = db.get_complaint_stats(student_id=updated["student_id"])

    socketio.emit(
        "complaint_status_updated",
        {
            "complaint": updated,
            "stats": admin_stats,
            "server_time": updated["updated_at"],
        },
        to="admins",
    )
    socketio.emit(
        "complaint_status_updated",
        {
            "complaint": updated,
            "stats": student_stats,
            "server_time": updated["updated_at"],
        },
        to=f"student:{updated['student_id']}",
    )

    return jsonify({"complaint": updated, "stats": admin_stats})


@socketio.on("connect")
def handle_socket_connect(auth: Optional[dict[str, Any]] = None) -> bool:
    token = None
    if isinstance(auth, dict):
        token = auth.get("token")
    if not token:
        token = request.args.get("token")

    user = verify_token(token)
    if not user:
        return False

    sid = request.sid
    with _socket_users_lock:
        _socket_users[sid] = user

    if user["role"] == "admin":
        join_room("admins")
        emit(
            "connection_verified",
            {
                "role": "admin",
                "room": "admins",
                "server_time": db.utc_now_iso(),
            },
        )
    else:
        student_room = f"student:{user['id']}"
        join_room(student_room)
        emit(
            "connection_verified",
            {
                "role": "student",
                "room": student_room,
                "server_time": db.utc_now_iso(),
            },
        )
    return True


@socketio.on("disconnect")
def handle_socket_disconnect() -> None:
    sid = request.sid
    with _socket_users_lock:
        _socket_users.pop(sid, None)


@socketio.on("join_admin")
def handle_join_admin(_data: Any = None) -> None:
    with _socket_users_lock:
        user = _socket_users.get(request.sid)
    if not user or user["role"] != "admin":
        emit(
            "auth_error",
            {"error": "Forbidden: students cannot subscribe to private administrator events."},
        )
        return
    join_room("admins")


@socketio.on("sync_missed")
def handle_sync_missed(data: Optional[dict[str, Any]] = None) -> None:
    with _socket_users_lock:
        user = _socket_users.get(request.sid)
    if not user:
        emit("auth_error", {"error": "Authentication required."})
        return

    since = None
    if isinstance(data, dict) and isinstance(data.get("since"), str):
        since = data["since"].strip() or None

    server_time = db.utc_now_iso()
    if user["role"] == "admin":
        complaints = db.list_complaints(since=since)
        stats = db.get_complaint_stats()
    else:
        complaints = db.list_complaints(student_id=user["id"], since=since)
        stats = db.get_complaint_stats(student_id=user["id"])

    emit(
        "sync_state",
        {
            "complaints": complaints,
            "stats": stats,
            "server_time": server_time,
        },
    )


if __name__ == "__main__":
    db.init_db()
    port = int(os.environ.get("FLASK_PORT", "5001"))
    socketio.run(
        app,
        host="127.0.0.1",
        port=port,
        debug=False,
        use_reloader=False,
        allow_unsafe_werkzeug=True,
    )
