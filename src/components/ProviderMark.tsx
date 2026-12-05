import { accountProviderByKey } from "../catalog/accountProviders";
import "./ProviderMark.css";

const pilotArtwork: Record<string, string> = {
  cash: "cash.png", kcb: "kcb.png", hfcb: "hfcb.png", "t-kash": "t-kash.png", ziidi: "ziidi.png", "kcb-m-pesa": "kcb-m-pesa.jpg",
  equity: "equity.png", "co-operative": "co-operative.jpg", absa: "absa.png", ncba: "ncba.svg",
  im: "im.png", dtb: "dtb.png", stanbic: "stanbic.png", "standard-chartered": "standard-chartered.png",
  family: "family.png", "national-bank": "national-bank.png", "m-pesa": "m-pesa.png",
  "airtel-money": "airtel-money.ico", fuliza: "fuliza.png", "m-shwari": "m-shwari.png",
  paypal: "paypal.png", payoneer: "payoneer.png", skrill: "skrill.png", pesapal: "pesapal.png",
};

const fallback = "/provider-assets/fallback.svg";

export function ProviderMark({ providerKey, imageUrl }: { providerKey?: string | null; imageUrl?: string }) {
  const provider = accountProviderByKey(providerKey);
  const filename = provider && pilotArtwork[provider.key];
  const catalogArtwork = import.meta.env.VITE_PERSONAL_FINANCE_PILOT_ARTWORK === "true" && filename
    ? `/provider-assets/pilot/${filename}`
    : provider?.assetPath ?? fallback;

  return <span className={provider ? `provider-mark provider-mark--${provider.key}` : "provider-mark"}>
    <img key={imageUrl} src={imageUrl ?? catalogArtwork} alt="" onError={(event) => {
      const image = event.currentTarget;
      const current = image.getAttribute("src");
      if (imageUrl && current === imageUrl) image.src = catalogArtwork;
      else if (current === catalogArtwork && provider && catalogArtwork !== provider.assetPath) image.src = provider.assetPath;
      else if (current !== fallback) image.src = fallback;
    }} />
  </span>;
}
