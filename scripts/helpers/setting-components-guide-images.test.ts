import dedent from 'dedent';
import {
  describe,
  expect,
  it
} from 'vitest';

import {
  findComponentSectionsWithoutImage,
  getComponentImagePath,
  getComponentSectionNames
} from './setting-components-guide-images.ts';

const GUIDE = dedent`
  # Setting components

  ## AlphaComponent

  ![AlphaComponent](./images/setting-components/AlphaComponent.png)

  ## BetaComponent

  No picture here.

  ## GammaComponent

  ![Wrong](./images/setting-components/AlphaComponent.png)

  ## Settings tabs

  Not a component, so it needs no picture.

  ## DeltaComponent\n
`;

describe('getComponentImagePath', () => {
  it('should name the image after the component', () => {
    expect(getComponentImagePath('ListComponent')).toBe('./images/setting-components/ListComponent.png');
  });
});

describe('getComponentSectionNames', () => {
  it('should list only the component sections, in order', () => {
    expect(getComponentSectionNames(GUIDE)).toEqual(['AlphaComponent', 'BetaComponent', 'GammaComponent', 'DeltaComponent']);
  });
});

describe('findComponentSectionsWithoutImage', () => {
  it('should report a section with no image, one showing another component, and the last section', () => {
    expect(findComponentSectionsWithoutImage(GUIDE)).toEqual(['BetaComponent', 'GammaComponent', 'DeltaComponent']);
  });

  it('should accept CRLF line endings', () => {
    expect(findComponentSectionsWithoutImage(GUIDE.replaceAll('\n', '\r\n'))).toEqual(['BetaComponent', 'GammaComponent', 'DeltaComponent']);
  });

  it('should report nothing when every component section shows its image', () => {
    expect(findComponentSectionsWithoutImage('## AlphaComponent\n\n![A](./images/setting-components/AlphaComponent.png)\n')).toEqual([]);
  });
});
