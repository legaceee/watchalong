export interface AthleteAvatar {
  id: string;
  name: string;
  sport: 'football' | 'basketball' | 'cricket' | 'tennis' | 'mma' | 'racing';
  team: string;
  image: string;
  trending?: boolean;
}

export const ATHLETE_AVATARS: Record<string, AthleteAvatar[]> = {
  mma: [
    { id: 'mma-1', name: 'Jon Jones', sport: 'mma', team: 'UFC Heavyweight', image: 'https://images.unsplash.com/photo-1517838277536-f5f99be501cd?w=150&auto=format&fit=crop&q=80', trending: true },
    { id: 'mma-2', name: 'Israel Adesanya', sport: 'mma', team: 'UFC Middleweight', image: 'https://images.unsplash.com/photo-1544717305-2782549b5136?w=150&auto=format&fit=crop&q=80', trending: true },
    { id: 'mma-3', name: 'Alex Pereira', sport: 'mma', team: 'UFC Light Heavyweight', image: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80', trending: true },
    { id: 'mma-4', name: 'Sean O\'Malley', sport: 'mma', team: 'UFC Bantamweight', image: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150&auto=format&fit=crop&q=80' },
    { id: 'mma-5', name: 'Islam Makhachev', sport: 'mma', team: 'UFC Lightweight', image: 'https://images.unsplash.com/photo-1492562080023-ab3db95bfbce?w=150&auto=format&fit=crop&q=80', trending: true },
    { id: 'mma-6', name: 'Khabib Nurmagomedov', sport: 'mma', team: 'UFC Hall of Fame', image: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=150&auto=format&fit=crop&q=80' },
    { id: 'mma-7', name: 'Conor McGregor', sport: 'mma', team: 'UFC Lightweight', image: 'https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?w=150&auto=format&fit=crop&q=80', trending: true },
    { id: 'mma-8', name: 'Dustin Poirier', sport: 'mma', team: 'UFC Lightweight', image: 'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=150&auto=format&fit=crop&q=80' },
    { id: 'mma-9', name: 'Max Holloway', sport: 'mma', team: 'UFC BMF', image: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80' },
    { id: 'mma-10', name: 'Justin Gaethje', sport: 'mma', team: 'UFC Lightweight', image: 'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=150&auto=format&fit=crop&q=80' },
  ],
  football: [
    { id: 'fb-1', name: 'Lionel Messi', sport: 'football', team: 'Inter Miami', image: 'https://images.unsplash.com/photo-1508214751196-bcfd4ca60f91?w=150&auto=format&fit=crop&q=80', trending: true },
    { id: 'fb-2', name: 'Cristiano Ronaldo', sport: 'football', team: 'Al Nassr', image: 'https://images.unsplash.com/photo-1501196354995-cbb51c65aaea?w=150&auto=format&fit=crop&q=80', trending: true },
    { id: 'fb-3', name: 'Kylian Mbappé', sport: 'football', team: 'Real Madrid', image: 'https://images.unsplash.com/photo-1492562080023-ab3db95bfbce?w=150&auto=format&fit=crop&q=80', trending: true },
    { id: 'fb-4', name: 'Erling Haaland', sport: 'football', team: 'Manchester City', image: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=150&auto=format&fit=crop&q=80' },
    { id: 'fb-5', name: 'Jude Bellingham', sport: 'football', team: 'Real Madrid', image: 'https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?w=150&auto=format&fit=crop&q=80' },
    { id: 'fb-6', name: 'Neymar Jr', sport: 'football', team: 'Al Hilal', image: 'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=150&auto=format&fit=crop&q=80' },
    { id: 'fb-7', name: 'Kevin De Bruyne', sport: 'football', team: 'Manchester City', image: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80' },
    { id: 'fb-8', name: 'Mohamed Salah', sport: 'football', team: 'Liverpool', image: 'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=150&auto=format&fit=crop&q=80' },
  ],
  basketball: [
    { id: 'bb-1', name: 'LeBron James', sport: 'basketball', team: 'LA Lakers', image: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80', trending: true },
    { id: 'bb-2', name: 'Stephen Curry', sport: 'basketball', team: 'Golden State Warriors', image: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150&auto=format&fit=crop&q=80', trending: true },
    { id: 'bb-3', name: 'Kevin Durant', sport: 'basketball', team: 'Phoenix Suns', image: 'https://images.unsplash.com/photo-1492562080023-ab3db95bfbce?w=150&auto=format&fit=crop&q=80' },
    { id: 'bb-4', name: 'Giannis Antetokounmpo', sport: 'basketball', team: 'Milwaukee Bucks', image: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=150&auto=format&fit=crop&q=80' },
    { id: 'bb-5', name: 'Luka Dončić', sport: 'basketball', team: 'Dallas Mavericks', image: 'https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?w=150&auto=format&fit=crop&q=80', trending: true },
    { id: 'bb-6', name: 'Victor Wembanyama', sport: 'basketball', team: 'San Antonio Spurs', image: 'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=150&auto=format&fit=crop&q=80' },
  ],
  cricket: [
    { id: 'cr-1', name: 'Virat Kohli', sport: 'cricket', team: 'India', image: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=150&auto=format&fit=crop&q=80', trending: true },
    { id: 'cr-2', name: 'Rohit Sharma', sport: 'cricket', team: 'India', image: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80', trending: true },
    { id: 'cr-3', name: 'MS Dhoni', sport: 'cricket', team: 'CSK Legend', image: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150&auto=format&fit=crop&q=80' },
    { id: 'cr-4', name: 'Jasprit Bumrah', sport: 'cricket', team: 'India', image: 'https://images.unsplash.com/photo-1492562080023-ab3db95bfbce?w=150&auto=format&fit=crop&q=80' },
    { id: 'cr-5', name: 'Ben Stokes', sport: 'cricket', team: 'England', image: 'https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?w=150&auto=format&fit=crop&q=80' },
  ],
  tennis: [
    { id: 'tn-1', name: 'Novak Djokovic', sport: 'tennis', team: 'Serbia', image: 'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=150&auto=format&fit=crop&q=80', trending: true },
    { id: 'tn-2', name: 'Carlos Alcaraz', sport: 'tennis', team: 'Spain', image: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80', trending: true },
    { id: 'tn-3', name: 'Jannik Sinner', sport: 'tennis', team: 'Italy', image: 'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=150&auto=format&fit=crop&q=80' },
    { id: 'tn-4', name: 'Rafael Nadal', sport: 'tennis', team: 'Spain', image: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80' },
  ],
  racing: [
    { id: 'rc-1', name: 'Lewis Hamilton', sport: 'racing', team: 'Ferrari / Mercedes', image: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150&auto=format&fit=crop&q=80', trending: true },
    { id: 'rc-2', name: 'Max Verstappen', sport: 'racing', team: 'Red Bull Racing', image: 'https://images.unsplash.com/photo-1492562080023-ab3db95bfbce?w=150&auto=format&fit=crop&q=80', trending: true },
    { id: 'rc-3', name: 'Charles Leclerc', sport: 'racing', team: 'Scuderia Ferrari', image: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=150&auto=format&fit=crop&q=80' },
    { id: 'rc-4', name: 'Lando Norris', sport: 'racing', team: 'McLaren F1', image: 'https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?w=150&auto=format&fit=crop&q=80' },
  ],
};

export const DEFAULT_AVATAR: AthleteAvatar = {
  id: 'default-user',
  name: 'Cyber Fan',
  sport: 'mma',
  team: 'StreamPulse Premium',
  image: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
};
