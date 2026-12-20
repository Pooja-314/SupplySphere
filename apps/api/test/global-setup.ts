// Fresh deterministic dataset once per test run.
export default async function () {
  await import("./setup");
  const { main } = await import("../prisma/seed");
  await main({ reset: true, quiet: true });
  const { prisma } = await import("../src/lib/prisma");
  await prisma.$disconnect();
}
