import { useState } from 'react';
import { APK, deviceOf, remember, stopAsking, TESTFLIGHT, useInstall, type Device } from './install.ts';
import { Sheet } from './Sheet.tsx';

const BETTER: Record<Device, string> = {
  android: 'Your phone buzzes at every four, six and wicket, and the score can stay on your lock screen.',
  iphone: 'Your phone buzzes at every four, six and wicket.',
  computer: 'On your phone it buzzes at every four, six and wicket.',
};

/** How to do it by hand, in a browser that does not let a page ask. */
const STEPS: Record<Device, string> = {
  android: 'Open the menu of your browser, then tap Add to Home screen or Install.',
  iphone: 'Tap Share in your browser, then Add to Home Screen.',
  computer: '',
};

interface LinksProps {
  device?: Device;
  /** For the pictures and the tests. */
  testflight?: string;
}

/** What fits this device comes first. A computer is offered both apps, for the phone next to it. */
export function AppLinks({ device = deviceOf(navigator), testflight = TESTFLIGHT }: LinksProps) {
  const { prompt } = useInstall();
  const [steps, setSteps] = useState(false);
  const android = device !== 'iphone';
  const iphone = device !== 'android' && testflight !== '';
  const page = device !== 'computer' || prompt !== null;
  const add = () => {
    remember();
    if (prompt) prompt();
    else setSteps(true);
  };
  return (
    <div className="getapp">
      {android && (
        <div>
          <a className="btn btn--primary" href={APK} onClick={remember}>
            Download for Android
          </a>
          <p className="note">Open the file once it is there. Android asks if your browser may install apps: allow it.</p>
        </div>
      )}
      {iphone && (
        <div>
          <a className="btn btn--primary" href={testflight} target="_blank" rel="noreferrer" onClick={remember}>
            Get it for iPhone
          </a>
          <p className="note">Through TestFlight, Apple’s free app for trying new apps.</p>
        </div>
      )}
      {page && (
        <div>
          <button className={android || iphone ? 'btn' : 'btn btn--primary'} type="button" onClick={add}>
            {device === 'computer' ? 'Install on this computer' : 'Add to Home Screen'}
          </button>
          <p className="note" role="status">
            {steps ? STEPS[device] : 'Nothing to download: this website, with an icon of its own.'}
          </p>
        </div>
      )}
    </div>
  );
}

/** Asks once, on the website only. */
export function AppSheet({ device = deviceOf(navigator), testflight }: LinksProps) {
  return (
    <Sheet id="getapp" title="Krikbuzz is better in the app" onClose={stopAsking}>
      <p>{BETTER[device]}</p>
      <AppLinks device={device} testflight={testflight} />
      <button className="picker__none" type="button" onClick={stopAsking}>
        Stay on the website
      </button>
    </Sheet>
  );
}
