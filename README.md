# HSGS Hackathon Backend

Backend API for student quiz submission tracking, Canvas LMS synchronization, and dynamic ELO rating calculation. Built with ElysiaJS, Drizzle ORM, and Bun.

## Features

- Dynamic ELO Rating Engine: Calculates adaptive skill ratings for students and difficulty ratings for quiz questions based on submission outcomes.
- Canvas LMS Integration: Automated scheduled synchronization via cron and on-demand manual sync for course enrollments, quizzes, and student submissions.
- Course and Cohort Management: Supports multiple Canvas courses, custom motivational quotes, debt tracking, and course-specific rating thresholds.
- Sub-Leaderboards: Custom grouping of students into targeted cohorts with isolated leaderboards.
- Authentication: Secure session management via Better Auth, supporting email/password sign-in and cookie-based authorization for administrative routes.
- Problem Recommendations: Skill-gap analysis matching students with unsolved questions tailored to their cluster rating.

## Tech Stack

- Runtime: Bun
- Web Framework: ElysiaJS with `@elysiajs/cors`
- Database: PostgreSQL with Drizzle ORM and `bun:sql` driver
- Authentication: Better Auth with Drizzle PostgreSQL adapter
- Task Scheduling: `node-cron`
- Data Validation: Zod

## Prerequisites

- Bun v1.1.0 or newer
- PostgreSQL 14 or newer
- Canvas LMS instance with an API access token

## Environment Variables

Copy the example configuration to `.env`:

```bash
cp .env.example .env
```

Configure the following variables in `.env`:

| Variable | Description | Default | Required |
| --- | --- | --- | --- |
| `DATABASE_URL` | PostgreSQL connection string (`postgresql://user:pass@host:5432/dbname`) | None | Yes |
| `CANVAS_BASE_URL` | Canvas instance URL without trailing slash | None | Yes |
| `CANVAS_ACCESS_TOKEN` | Canvas LMS API access token | None | Yes |
| `COURSE_ID` | Default Canvas course identifier to synchronize | None | Yes |
| `PORT` | HTTP server port | `3001` | No |
| `NODE_ENV` | Runtime environment (`development`, `production`, `test`) | `development` | No |
| `SYNC_PASSWORD` | Access key for manual synchronization endpoints (minimum 8 characters) | None | Yes |
| `CRON_INTERVAL` | Cron expression for automated Canvas synchronization | `*/45 * * * *` | No |

## Database Setup

1. Push schema directly to the database:

```bash
bun run db:push
```

2. Alternatively, generate and execute formal migrations:

```bash
bun run db:generate
bun run db:migrate
```

3. Launch Drizzle Studio to inspect database records in a browser:

```bash
bun run db:studio
```

### Quiz availability

Apply migration `0004_quiz_availability` with `bun run db:migrate` before
starting the updated backend. The first successful course sync refreshes
existing questions. No rating rebuild or deletion is needed.

Each full Canvas quiz listing controls the course's public problem library,
recommendations, unsolved exercises and leaderboard completion counts. Sync
hides unpublished, override-only, locked, expired, future and removed quizzes.
A teacher token's missing `participate_as_student` permission alone does not
hide a quiz. Dates are evaluated at sync time. Canvas still enforces individual
enrollment, prerequisites and other student-specific access rules.

Previously stored submissions and ratings remain available as history.
When a quiz reopens, sync requests its full submission history and skips
attempts that are already stored.

## Admin Account Creation

Create an initial administrator account for accessing protected admin endpoints and the frontend admin dashboard:

```bash
bun scripts/create-user.ts "Admin Name" "admin@example.com" "SecurePassword123"
```

## Running the Server

Start in development mode with hot-reloading:

```bash
bun run dev
```

Start in production mode:

```bash
bun run start
```

### Stopping the server

- Press Ctrl+C once to stop accepting requests and scheduling syncs. The server
  waits for active requests and all running syncs, including every remaining
  course in a full sync, before closing the database pool and exiting.
- Press Ctrl+C again while waiting to see the number of active syncs.
- A third Ctrl+C forces immediate exit with code 130. Unfinished work can be lost.

SIGTERM starts the same graceful shutdown and does not count as a Ctrl+C.
The server has no automatic force-exit timeout. Allow enough time for syncs
to finish when configuring a container's stop timeout.

The server listens on the configured `PORT` (default: `http://localhost:3001`).

## Running Tests

Execute the automated test suite using Bun test runner:

```bash
bun test
```

## API Overview

### Health and Information
- `GET /api/health`: Health status check.
- `GET /`: API version, timestamp, and route directory.

### Courses and Settings
- `GET /api/courses`: List synchronized courses.
- `GET /api/courses/:courseId/students`: List students enrolled in a course.
- `GET /api/admin/courses`: List courses with enrollment counts, question statistics, and rating thresholds (requires authentication).
- `GET /api/admin/courses/:id/settings`: Fetch course display settings and custom thresholds.
- `PUT /api/admin/courses/:id/settings`: Update quotes, debt display, and custom rating cutoffs.

### Rankings and Sub-Leaderboards
- `GET /api/ranking/:courseId`: Retrieve ranked student leaderboard for a course.
- `GET /api/ranking/sub/:id`: Retrieve rankings for a specific sub-leaderboard cohort.
- `GET /api/admin/sub-leaderboards/course/:courseId`: List sub-leaderboards for a course.
- `POST /api/admin/sub-leaderboards`: Create a sub-leaderboard with assigned student IDs.
- `DELETE /api/admin/sub-leaderboards/:id`: Delete a sub-leaderboard.

### Synchronization
- `POST /api/sync`: Trigger manual Canvas synchronization. Requires JSON body:
  `{"password": "your_sync_password", "courseId": "optional_course_id"}`
- `GET /api/sync/status/:courseId`: Retrieve sync status and last run timestamp.

### Authentication
- `POST /api/auth/sign-in/email`: Better Auth sign-in endpoint.
- `POST /api/auth/sign-up/email`: Better Auth registration endpoint.
- `GET /api/auth/get-session`: Verify active session cookie.

## Production Deployment

### Option 1: Systemd Service

1. Create a service file at `/etc/systemd/system/hsgs-backend.service`:

```ini
[Unit]
Description=HSGS Hackathon Backend API
After=network.target postgresql.service

[Service]
Type=simple
User=deploy
WorkingDirectory=/var/www/hsgs-hackathon-backend
EnvironmentFile=/var/www/hsgs-hackathon-backend/.env
ExecStart=/usr/local/bin/bun run index.ts
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

2. Enable and start the service:

```bash
sudo systemctl daemon-reload
sudo systemctl enable hsgs-backend
sudo systemctl start hsgs-backend
```

### Option 2: Docker Container

1. Build the Docker image:

```bash
docker build -t hsgs-backend .
```

2. Run the container:

```bash
docker run -d \
  --name hsgs-backend \
  -p 3001:3001 \
  --env-file .env \
  --restart unless-stopped \
  hsgs-backend
```

### Reverse Proxy Configuration (Nginx)

Route external API traffic through Nginx to the internal Bun process, preserving authorization headers and cookies:

```nginx
server {
    listen 80;
    server_name api.example.com;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

## ELO Rating System Details

Ratings adapt after each quiz submission using standard ELO formulas with dynamic K-factors:

- User K-factor: `80 * e^(-submissions / 20) + 30`
- Question K-factor: `80 * e^(-submissions / 30) + 15`

New participants experience higher initial rating mobility, which stabilizes as their submission volume increases. Questions with fewer submissions adjust difficulty quickly, reaching stability as more students attempt them.

## Rebuild profile and leaderboard ratings

Deploy the updated backend to every instance first. Profile history is calculated
from stored first attempts in submission order when the profile is requested.
There is no history table to clear. Deploy the updated frontend for quiz names
and the first rating change.

To repair stored topic ratings across all courses, run these commands in the
**backend** directory or running backend container with the intended
`DATABASE_URL`. Confirm the database target and take a restorable snapshot
before applying changes. Pause scheduled and manual Canvas sync during repair.

1. Run `bun run ratings:rebuild` for a read-only preview. Check the quiz count
   against the expected dataset. Review the counts of topic rows to insert,
   update, and remove. Stop if the quiz data is incomplete or the changes are
   unexpected.
2. Run `bun run ratings:rebuild --apply` once. This recalculates topic ratings
   and counts using stored scores and **current** quiz tags. It removes obsolete
   topic rows for learner-course records with stored quizzes. Records with zero
   quizzes keep their topic rows, counted in `preservedWithoutQuizzes`.
3. Repeat `bun run ratings:rebuild`. Expect `learnerCoursesChanged`, `insert`,
   `update`, and `remove` to be zero. Check a profile and the corresponding
   course leaderboard before resuming sync.

The write runs in one transaction and blocks writes to the source tables
while it runs. A lock timeout or invalid source data aborts the transaction.
Investigate the error and repeat the preview before retrying. To undo a
committed repair, restore the affected topic rows from the pre-repair backup.
The command leaves quizzes, scores, user and question Elo, and Canvas sync
state untouched. It cannot recover missing attempts or historical tag edits.
