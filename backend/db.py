import os
import secrets
import sqlite3
from datetime import datetime, timezone
from typing import Any, Optional

DB_PATH = os.environ.get(
    "SQLITE_DB_PATH",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "complaints.db"),
)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=15.0, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db() -> None:
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    conn = get_connection()
    try:
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.execute("PRAGMA synchronous = NORMAL;")
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                full_name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE,
                student_id TEXT UNIQUE,
                department TEXT,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL CHECK(role IN ('student', 'admin')),
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS complaints (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                complaint_code TEXT NOT NULL UNIQUE,
                student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                category TEXT NOT NULL,
                priority TEXT NOT NULL CHECK(priority IN ('Low', 'Medium', 'High', 'Urgent')),
                location TEXT,
                description TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'In Progress', 'Resolved')),
                admin_note TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS complaint_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                complaint_id INTEGER NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
                status TEXT NOT NULL,
                note TEXT,
                changed_by_name TEXT NOT NULL,
                changed_by_role TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_complaints_student_id ON complaints(student_id);
            CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints(status);
            CREATE INDEX IF NOT EXISTS idx_complaints_updated_at ON complaints(updated_at);
            CREATE INDEX IF NOT EXISTS idx_complaints_created_at ON complaints(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_history_complaint_id ON complaint_history(complaint_id);
            """
        )
    finally:
        conn.close()


def _generate_complaint_code(conn: sqlite3.Connection) -> str:
    year = datetime.now(timezone.utc).year
    row = conn.execute("SELECT COALESCE(MAX(id), 0) AS max_id FROM complaints").fetchone()
    next_num = int(row["max_id"]) + 1
    suffix = secrets.token_hex(2).upper()
    return f"CMP-{year}-{next_num:04d}-{suffix}"


def _serialize_complaint(row: sqlite3.Row, history_rows: list[sqlite3.Row]) -> dict[str, Any]:
    return {
        "id": row["id"],
        "complaint_code": row["complaint_code"],
        "student_id": row["student_id"],
        "student_name": row["student_name"],
        "student_email": row["student_email"],
        "student_university_id": row["student_university_id"],
        "student_department": row["student_department"],
        "title": row["title"],
        "category": row["category"],
        "priority": row["priority"],
        "location": row["location"] or "",
        "description": row["description"],
        "status": row["status"],
        "admin_note": row["admin_note"] or "",
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "history": [
            {
                "id": h["id"],
                "status": h["status"],
                "note": h["note"] or "",
                "changed_by_name": h["changed_by_name"],
                "changed_by_role": h["changed_by_role"],
                "created_at": h["created_at"],
            }
            for h in history_rows
        ],
    }


def _fetch_histories_map(
    conn: sqlite3.Connection, complaint_ids: list[int]
) -> dict[int, list[sqlite3.Row]]:
    if not complaint_ids:
        return {}
    placeholders = ",".join("?" for _ in complaint_ids)
    rows = conn.execute(
        f"""
        SELECT id, complaint_id, status, note, changed_by_name, changed_by_role, created_at
        FROM complaint_history
        WHERE complaint_id IN ({placeholders})
        ORDER BY id ASC
        """,
        tuple(complaint_ids),
    ).fetchall()
    result: dict[int, list[sqlite3.Row]] = {cid: [] for cid in complaint_ids}
    for r in rows:
        result.setdefault(r["complaint_id"], []).append(r)
    return result


def get_complaint_by_id(complaint_id: int) -> Optional[dict[str, Any]]:
    conn = get_connection()
    try:
        row = conn.execute(
            """
            SELECT c.*, u.full_name AS student_name, u.email AS student_email,
                   u.student_id AS student_university_id, u.department AS student_department
            FROM complaints c
            JOIN users u ON u.id = c.student_id
            WHERE c.id = ?
            """,
            (complaint_id,),
        ).fetchone()
        if not row:
            return None
        histories = _fetch_histories_map(conn, [row["id"]])
        return _serialize_complaint(row, histories.get(row["id"], []))
    finally:
        conn.close()


def get_complaint_stats(student_id: Optional[int] = None) -> dict[str, int]:
    conn = get_connection()
    try:
        if student_id is not None:
            row = conn.execute(
                """
                SELECT
                    COUNT(*) AS total,
                    SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END) AS pending,
                    SUM(CASE WHEN status = 'In Progress' THEN 1 ELSE 0 END) AS in_progress,
                    SUM(CASE WHEN status = 'Resolved' THEN 1 ELSE 0 END) AS resolved
                FROM complaints
                WHERE student_id = ?
                """,
                (student_id,),
            ).fetchone()
        else:
            row = conn.execute(
                """
                SELECT
                    COUNT(*) AS total,
                    SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END) AS pending,
                    SUM(CASE WHEN status = 'In Progress' THEN 1 ELSE 0 END) AS in_progress,
                    SUM(CASE WHEN status = 'Resolved' THEN 1 ELSE 0 END) AS resolved
                FROM complaints
                """
            ).fetchone()
        return {
            "total": int(row["total"] or 0),
            "pending": int(row["pending"] or 0),
            "in_progress": int(row["in_progress"] or 0),
            "resolved": int(row["resolved"] or 0),
        }
    finally:
        conn.close()


def list_complaints(
    *,
    student_id: Optional[int] = None,
    since: Optional[str] = None,
) -> list[dict[str, Any]]:
    conn = get_connection()
    try:
        clauses: list[str] = []
        params: list[Any] = []
        if student_id is not None:
            clauses.append("c.student_id = ?")
            params.append(student_id)
        if since:
            clauses.append("c.updated_at > ?")
            params.append(since)
        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        rows = conn.execute(
            f"""
            SELECT c.*, u.full_name AS student_name, u.email AS student_email,
                   u.student_id AS student_university_id, u.department AS student_department
            FROM complaints c
            JOIN users u ON u.id = c.student_id
            {where_sql}
            ORDER BY c.created_at DESC, c.id DESC
            """,
            tuple(params),
        ).fetchall()
        ids = [r["id"] for r in rows]
        histories = _fetch_histories_map(conn, ids)
        return [_serialize_complaint(r, histories.get(r["id"], [])) for r in rows]
    finally:
        conn.close()


def create_complaint(
    *,
    student_id: int,
    student_name: str,
    title: str,
    category: str,
    priority: str,
    location: str,
    description: str,
) -> dict[str, Any]:
    conn = get_connection()
    try:
        conn.execute("BEGIN IMMEDIATE")
        now = utc_now_iso()
        complaint_code = _generate_complaint_code(conn)
        cursor = conn.execute(
            """
            INSERT INTO complaints (
                complaint_code, student_id, title, category, priority,
                location, description, status, admin_note, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Pending', '', ?, ?)
            """,
            (
                complaint_code,
                student_id,
                title,
                category,
                priority,
                location,
                description,
                now,
                now,
            ),
        )
        new_id = int(cursor.lastrowid)
        conn.execute(
            """
            INSERT INTO complaint_history (
                complaint_id, status, note, changed_by_name, changed_by_role, created_at
            ) VALUES (?, 'Pending', 'Complaint submitted by student.', ?, 'student', ?)
            """,
            (new_id, student_name, now),
        )
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()

    complaint = get_complaint_by_id(new_id)
    assert complaint is not None
    return complaint


def update_complaint_status(
    *,
    complaint_id: int,
    new_status: str,
    admin_note: str,
    admin_name: str,
) -> Optional[dict[str, Any]]:
    conn = get_connection()
    try:
        conn.execute("BEGIN IMMEDIATE")
        existing = conn.execute(
            "SELECT id, status, admin_note FROM complaints WHERE id = ?",
            (complaint_id,),
        ).fetchone()
        if not existing:
            conn.execute("ROLLBACK")
            return None

        now = utc_now_iso()
        conn.execute(
            """
            UPDATE complaints
            SET status = ?, admin_note = ?, updated_at = ?
            WHERE id = ?
            """,
            (new_status, admin_note, now, complaint_id),
        )
        history_note = (
            admin_note.strip()
            if admin_note.strip()
            else f"Status changed from {existing['status']} to {new_status}."
        )
        conn.execute(
            """
            INSERT INTO complaint_history (
                complaint_id, status, note, changed_by_name, changed_by_role, created_at
            ) VALUES (?, ?, ?, ?, 'admin', ?)
            """,
            (complaint_id, new_status, history_note, admin_name, now),
        )
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()

    return get_complaint_by_id(complaint_id)
