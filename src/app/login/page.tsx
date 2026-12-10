import { Suspense } from "react";
import AuthForm from "@/components/AuthForm";

export default function LoginPage() {
  return (
    <div className="mx-auto mt-8 max-w-md">
      <Suspense>
        <AuthForm />
      </Suspense>
    </div>
  );
}
