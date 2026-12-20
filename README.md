# DemoMed Risk Scoring

This is my solution for the DemoMed Healthcare API assessment.

It pulls all the patients from the API, gives each one a risk score based on their blood pressure, temperature and age, and then makes three lists:

- **High-risk patients**: total score of 4 or more
- **Fever patients**: temperature of 99.6°F or higher
- **Data quality issues**: anyone with a missing or broken BP, temperature or age

I wrote it in TypeScript and used Vitest for the tests.

## How to run it

You need Node 20 or newer and [pnpm](https://pnpm.io).

```bash
pnpm install
cp .env.example .env
```

Then open `.env` and paste your API key after `DEMOMED_API_KEY=`. The `.env` file is in `.gitignore`, so the key never gets committed.

```bash
pnpm test         # runs all the tests
pnpm dev          # opens a web dashboard of the scored patients (does NOT submit)
pnpm start        # gets the patients, scores them, prints the results (does NOT submit)
pnpm submit       # same thing, but also submits the results
```

`pnpm dev` starts a React page at http://localhost:5173 with the alert counts, a filterable table of every patient and their scores, and invalid readings highlighted. The API key stays on the dev server; the page only gets the scored results.

I split `start` and `submit` on purpose. You only get 3 submission attempts, so I wanted to be able to look at the results first before using one.

`pnpm start` saves the raw patient data to `output/patients.json` and the three lists to `output/alerts.json`, so I can look at them afterwards.

## How the code is organized

- `src/scoring.ts`: the scoring rules. These are just plain functions with no API calls, which made them easy to test.
- `src/client.ts`: talks to the API. Handles pages, retries and weird responses.
- `src/index.ts`: runs everything and prints a table of every patient and their scores.
- `test/`: the tests.

## How I handled the tricky parts

**Blood pressure:** I score the top number (systolic) and the bottom number (diastolic) separately and use whichever is worse. One thing that surprised me: the diastolic number doesn't have an "Elevated" level. So `115/85` counts as Stage 1, and even `120/80` is Stage 1, because a diastolic of 80 falls in the 80–89 range.

**Gaps in the temperature ranges:** the spec says ≤99.5 is normal and 99.6–100.9 is a low fever, but something like 99.55 doesn't fit either one. I made each range start at its lower number. So anything 99.6 or higher is a fever, and 101.0 or higher is a high fever. That also means the fever list and "got temperature points" always match.

**Numbers stored as text:** if the API sends `"45"` instead of `45`, I still count it as a valid number, because the spec only says non-numeric text is invalid. Things like `"fifty-three"` or `"45 years"` are invalid.

**Bad data:** a broken field just gets 0 points, but the patient's other fields still get scored. A patient only shows up once in the data quality list, even if more than one field is bad.

**The API being unreliable:** the API can return rate limit errors (429) and random server errors (500/503), so the client retries those. It waits a little longer each time it retries, and if the API sends a `Retry-After` header, it waits that long instead. It also retries if it gets a "successful" response that doesn't actually have patient data in it. Errors like 401 (bad API key) don't get retried, because trying again won't fix them.

**Pages:** I ask for 20 patients per page (the max) so there are fewer requests and less chance of hitting the rate limit. It keeps going until the API says there are no more pages. It also removes duplicates and warns me if the number of patients I got doesn't match the total the API says it has.

**Submitting:** the submit request is never retried. If it got retried by accident, it could use up a second attempt.

## How I verified this

**Tests:** there are 90 tests. They cover:

- Every boundary in the rules, plus the number on each side of it. For example, ages 39, 40, 65 and 66, temperatures 99.5, 99.6, 100.9 and 101.0, and systolic 119, 120, 129, 130, 139 and 140.
- Blood pressure readings where the two numbers are in different stages, like `125/85`, `145/70` and `115/85`.
- All the bad values the spec gives as examples (`"150/"`, `"/90"`, `"INVALID"`, `"N/A"`, `"TEMP_ERROR"`, `"fifty-three"`, `"unknown"`, null and empty). Each one should score 0 and show up in the data quality list.
- The edges of the alert lists: a total of exactly 4 is high risk but 3 isn't, and exactly 99.6 counts as a fever.
- A fake (mocked) API for the client: multiple pages, duplicates, 429 errors, 500/503 errors, network errors, broken responses, and giving up after too many retries.

**Making sure the tests can actually fail:** I broke the code on purpose, one spot at a time, to check the tests would notice. For example, I changed `age >= 40` to `age > 40`, and changed blood pressure to only look at the top number. I tried 8 changes like that, and at least one test failed every time.

**Running it against a fake server:** I made a small local server that acts like the real API but returns a 429, then a 503, then a broken response before giving real data. The program got past all of them and got every patient. I checked each patient's score by hand and they all matched.

**Running it against the real API:** before submitting, I ran `pnpm start` and went through the table it prints. I checked that the number of patients matched the total and looked for any values the code wasn't handling.

**What I'd test next if I had more time:**

- Save some real responses from the API and use them as test data, so any new weird formats get covered.
- Values that are technically numbers but don't make sense, like a negative age, an age of 200, a temperature in Celsius, or BP of `0/0`. Right now those just get scored normally instead of flagged.
- A test for `index.ts` itself, the part that runs everything.

## AI usage

**Tools I used:** Claude (by Anthropic).

**What I used it for:** I used Claude to help set up the project, write the API client (retries and pages), write the tests, and write this README. I went through the scoring rules against the assessment instructions myself, and the decisions about the unclear parts are listed above.

**What I checked:** I didn't want to trust the tests just because they passed. So I had Claude break the code on purpose, one spot at a time, and made sure a test failed each time (the 8 changes described above). I also checked every patient's score by hand from the fake server run, and looked through the real data before submitting.

One thing that came up was the temperature gaps. The rules say ≤99.5 and 99.6–100.9, so a value like 99.55 doesn't fit anywhere. I picked a rule (each range starts at its lower number) and added tests for 99.55 and 100.95 so the behavior is clear and doesn't change by accident.
