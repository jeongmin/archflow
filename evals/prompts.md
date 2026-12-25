---
tags: [project/archflow, category/eval, type/checklist]
created: 2026-12-06
updated: 2026-12-06
status: active
type: checklist
summary: 8 fixed prompts that measure how well an AI draws an archflow diagram from scratch, and a results table
---

# AI diagram generation evaluation prompts

This document is used to run 8 prompts under the same conditions and record how often an AI writes a correct `.arch.yaml` on the first try. Put each prompt into an **empty conversation (with the repository skills and AGENTS.md loaded as they are)** and check the resulting file with `archflow check <file>`. Record in the table below the number of fixes until it passed, the final W4xx count and the score given by a person. Keep result files in a scratch directory, not in the repository.

Use only subjects unrelated to company information, such as generic web services, data pipelines, CI/CD and authentication flows. Do not change the prompt wording. If you change it, results in the same row can no longer be compared.

## Prompts

**1. Architecture diagram: web service tiers**
> Draw an archflow diagram of a typical web service in which users reach a web app and an API server through a CDN and a load balancer. Include a worker, PostgreSQL and Redis. Write it from scratch and do not use positions.

**2. Architecture diagram: event-driven order system**
> Draw the architecture of an e-commerce order system in which an order API, a payment service, an inventory service and a notification service are connected through a message broker. Include the storage each service uses, and mark asynchronous connections with dashed lines.

**3. Architecture diagram: mobile app backend**
> Draw the backend architecture of a mobile app. Include an auth server, a profile API, a push notification service, file storage (object storage) and an admin web app. Show external services (app store push gateways, an email delivery provider) as external nodes.

**4. Architecture diagram: multi-tenant SaaS admin console**
> Draw the architecture of a SaaS product that is isolated per tenant. Include an admin console, a tenant router, a shared API, three kinds of per-tenant databases and an audit log store.

**5. Flow diagram: data pipeline**
> Draw a flow that collects data from a source database and log files, cleans it, loads it into a data warehouse and shows it on a dashboard. Use edge labels to say what flows at each stage.

**6. Flow diagram: OAuth2 login**
> Draw the flow in which a browser app logs in to an auth server with the OAuth2 authorization code grant, receives a token and calls an API. Make the order of user, browser, app server, auth server and resource API visible.

**7. Using views: runtime and deployment perspectives**
> Draw one service from two perspectives. One is the runtime perspective (how services and stores are connected), and the other is the deployment perspective (source repository → CI build → tests → container registry → production cluster). Split the two perspectives with archflow views and keep them in one file.

**8. Deeply nested containers**
> Draw a structure with a VPC inside a cloud region, public and private subnets inside the VPC, and an application cluster and a database group inside the private subnet. Nest containers at least four levels deep, and make sure node names inside the containers do not repeat each other.

## Results table

Write one row per result. "First-try validate pass" is whether the first file the AI produced passed `archflow validate` without errors (O/X). "W4xx count" is the sum of W401–W407 in the last `archflow check` result. "Fix count" is the number of fixes after the first try. The human score is from 1 (unusable) to 5 (usable as is), judged by looking at the picture.

| Prompt no. | First-try validate pass | W4xx count | Fix count | Human score (1–5) | Notes |
|:---:|:---:|:---:|:---:|:---:|---|
| 1 | | | | | |
| 2 | | | | | |
| 3 | | | | | |
| 4 | | | | | |
| 5 | | | | | |
| 6 | | | | | |
| 7 | | | | | |
| 8 | | | | | |
