import React from 'react';
import SupportScreen from './SupportScreen';

/**
 * Legacy route alias — Help & Support is now unified inside SupportScreen
 * so Drawer ("Support") and Profile ("Help & Support") share one Support Hub.
 */
const HelpSupportScreen = (props: any) => <SupportScreen {...props} />;

export default HelpSupportScreen;
