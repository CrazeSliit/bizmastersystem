import Image from "next/image";

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="brand" role="img" aria-label="Bizmaster Solutions">
      <Image
        className="brand-purple"
        src="/logo-purple.png"
        alt=""
        width={900}
        height={294}
        unoptimized
        loading="eager"
      />
      <Image
        className="brand-white"
        src="/logo-white.png"
        alt=""
        width={900}
        height={294}
        unoptimized
        loading="eager"
      />
      {compact && (
        <Image
          className="brand-mark"
          src="/logo-mark-white.png"
          alt=""
          width={256}
          height={256}
          unoptimized
          loading="eager"
        />
      )}
    </span>
  );
}

export function Letterhead() {
  return (
    <Image
      className="letterhead"
      src="/Picture2.png"
      alt="Bizmaster Solutions, bizmastersolutions.lk, info@bizmastersolutions.lk, +94 777 960 231, +94 114 221 605, Techno Hub 152/7, Halbarawa Rd, Malabe"
      width={794}
      height={128}
      loading="eager"
      unoptimized
    />
  );
}
