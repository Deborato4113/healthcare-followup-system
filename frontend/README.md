# Follow-up — Clinic Dashboard (frontend)

Next.js (App Router) + Tailwind 4 dashboard for the healthcare follow-up backend.

## Run

```bash
cp .env.local.example .env.local   # set NEXT_PUBLIC_API_BASE_URL (default http://localhost:5000/api)
npm install
npm run dev                        # http://localhost:3000
```

Other scripts: `npm run lint`, `npm run build`, `npm start`.

## Notes

- All appointment times are shown and entered in IST (Asia/Kolkata).
- The first account is created at `/register` (admin). After that, registration is closed and an admin adds staff on the **Doctors** page.
- Only admins can add/deactivate doctors and delete patients.
