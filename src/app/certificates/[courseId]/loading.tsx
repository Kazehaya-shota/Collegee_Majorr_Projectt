export default function CertificateLoading() {
  return (
    <main className="route-loading" role="status" aria-live="polite">
      <div className="route-loading-mark" aria-hidden="true"><i /><i /><i /></div>
      <p>Varen</p>
      <strong>Loading your certificate…</strong>
      <span>Checking your course completion and learner details.</span>
    </main>
  );
}
