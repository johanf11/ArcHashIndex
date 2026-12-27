import IndexPage, { metadata } from "./index/page";

export const dynamic = "force-dynamic";
export { metadata };

export default function HomePage() {
  return <IndexPage />;
}

