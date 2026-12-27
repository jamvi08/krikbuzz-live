/** Where anybody can ask or complain. Shown to everyone, so only an address meant for that. */
export const CONTACT = 'tech.janhavi@gmail.com';

export function ContactLink() {
  return (
    <a className="contact" href={`mailto:${CONTACT}?subject=Krikbuzz%20Live`}>
      {CONTACT}
    </a>
  );
}
