import Link from "next/link";
export default function NotFound() {
  return <div className="grid min-h-screen place-items-center text-center"><div><h1 className="text-2xl font-semibold">Page not found</h1><Link className="mt-3 inline-block text-brand-600 underline" href="/">Go home</Link></div></div>;
}
