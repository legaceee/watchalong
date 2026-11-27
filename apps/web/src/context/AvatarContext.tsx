import React, { createContext, useContext, useState, useEffect } from 'react';
import { ATHLETE_AVATARS, DEFAULT_AVATAR, AthleteAvatar } from '../data/avatars';

interface AvatarContextType {
  avatar: AthleteAvatar;
  setAvatar: (avatar: AthleteAvatar) => void;
}

const AvatarContext = createContext<AvatarContextType | undefined>(undefined);

export const AvatarProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [avatar, setAvatarState] = useState<AthleteAvatar>(() => {
    const saved = localStorage.getItem('streampulse_user_avatar');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {
        return DEFAULT_AVATAR;
      }
    }
    return DEFAULT_AVATAR;
  });

  const setAvatar = (newAvatar: AthleteAvatar) => {
    setAvatarState(newAvatar);
    localStorage.setItem('streampulse_user_avatar', JSON.stringify(newAvatar));
  };

  return (
    <AvatarContext.Provider value={{ avatar, setAvatar }}>
      {children}
    </AvatarContext.Provider>
  );
};

export const useAvatar = () => {
  const context = useContext(AvatarContext);
  if (!context) throw new Error('useAvatar must be used within an AvatarProvider');
  return context;
};
