import { execFileSync } from "node:child_process";

const QUERY = `
query($login: String!) {
  user(login: $login) {
    contributionsCollection {
      contributionCalendar {
        weeks {
          contributionDays {
            date
            contributionCount
          }
        }
      }
    }
  }
}
`;

export function collectGitHubCommits(login: string): Record<string, number> {
  try {
    const raw = execFileSync(
      "gh",
      ["api", "graphql", "-f", `query=${QUERY}`, "-f", `login=${login}`],
      {
        encoding: "utf8",
        timeout: 15_000,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const parsed = JSON.parse(raw);
    const weeks = parsed?.data?.user?.contributionsCollection?.contributionCalendar?.weeks ?? [];
    const map: Record<string, number> = {};
    for (const w of weeks) {
      for (const d of w.contributionDays ?? []) {
        if (typeof d.date === "string") {
          map[d.date] = Number(d.contributionCount) || 0;
        }
      }
    }
    return map;
  } catch (err) {
    console.warn(`[github] Failed to fetch contributionsCollection via gh CLI: ${(err as Error).message}`);
    return {};
  }
}
