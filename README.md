# AI SUPER CRM

Multi-tenant subscription CRM for Doctors & Clinics, PMU Artists & Academies, Mehendi Artists, Makeup Artists & Studios, and Salons & Beauty Studios. ₹999/month after a 14-day trial.

## What is built (all 6 phases)
| Phase | Delivered |
|---|---|
| 1 | Architecture, PostgreSQL with row-level security, auth + email verification, registration with profession choice, onboarding, 14-day trial, Razorpay subscription (server-verified + webhooks), Super Admin panel, support tickets, audit logs |
| 2 | Dashboard, leads (pipeline, activities, convert), customers, appointments (clash checks), services, staff and roles, branches |
| 3 | Customer invoices (GST, PDF), payments (advance, part-pay, void), memberships/packages, loyalty points, inventory with stock movements, reports + CSV export, notifications |
| 4 | WhatsApp Business (inbox, send, templates), Google Calendar sync, Facebook/Instagram lead capture (webhook) |
| 5 | AI assistant (answers from your real data) and Voice-to-CRM: it can only read and *propose*; a person presses Apply |
| 6 | Automations: appointment reminders, birthday wishes, membership-expiry notices over WhatsApp, with run log and opt-out; analytics indexes |

## Honest status of external services
Code, tests and UI exist for every integration, but these were verified only against **mocked providers** (and one real Meta rejection of a fake token). They show **"Awaiting configuration"** until the owner of the platform adds credentials, and need a live test with real accounts before launch: Razorpay, SMTP, WhatsApp/Meta, Google Calendar, Anthropic API. See [ENV](docs/ENV.md) and [DEPLOYMENT](docs/DEPLOYMENT.md).

## Run locally
```bash
# 1. Postgres 14+ with the roles in docs/DEPLOYMENT.md; Redis is optional
cd backend && cp .env.example .env   # fill secrets
npm i && npm run migrate && npm run seed:superadmin && npm run dev   # :4000
cd ../frontend && npm i && npm run dev                          # :5173 (proxies /api)
```
Tests: `cd backend && npm test` (needs the `aisupercrm_test` DB; 67 tests).

Docs: [ARCHITECTURE](docs/ARCHITECTURE.md) · [DATABASE](docs/DATABASE.md) · [API](docs/API.md) · [ENV](docs/ENV.md) · [DEPLOYMENT](docs/DEPLOYMENT.md) · [ADMIN & USER GUIDE](docs/GUIDE.md)
