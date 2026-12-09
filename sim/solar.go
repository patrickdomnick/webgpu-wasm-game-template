package sim

import "math"

// SolarState holds sun direction, intensity, warmth, and twilight factor derived from 24h local time.
type SolarState struct {
	DirX      float32
	DirY      float32
	DirZ      float32
	Intensity float32
	Warmth    float32
	Twilight  float32
}

// ComputeSolarState computes smooth 24-hour sun direction and color mood.
func ComputeSolarState(hours float32) SolarState {
	for hours < 0 {
		hours += 24
	}
	for hours >= 24 {
		hours -= 24
	}

	// Sun rises around 06:00, peaks at 13:00, sets around 20:00.
	dayAngle := (float64(hours) - 6.0) / 14.0 * math.Pi
	isDay := hours >= 6.0 && hours <= 20.0

	var dirX, dirY, dirZ float64
	var intensity, warmth, twilight float64

	if isDay {
		elev := math.Sin(dayAngle)
		azim := math.Cos(dayAngle)
		dirX = -azim * 0.72
		dirY = 0.25 + elev*0.85
		dirZ = 0.36
		intensity = 0.45 + 0.55*elev
		// Golden hour warmth near sunrise/sunset
		horizonFactor := 1.0 - elev
		warmth = 0.15 + 0.85*horizonFactor*horizonFactor
		if elev < 0.28 {
			twilight = (0.28 - elev) / 0.28 * 0.65
		}
	} else {
		// Calm moonlit rim light at night
		nightProgress := float64(hours)
		if nightProgress < 6.0 {
			nightProgress += 24.0
		}
		nightAngle := (nightProgress - 20.0) / 10.0 * math.Pi
		dirX = math.Cos(nightAngle) * 0.45
		dirY = 0.55 + 0.25*math.Sin(nightAngle)
		dirZ = -0.35
		intensity = 0.34
		warmth = 0.08
		twilight = 1.0
	}

	invLen := 1.0 / math.Sqrt(dirX*dirX+dirY*dirY+dirZ*dirZ)
	return SolarState{
		DirX:      float32(dirX * invLen),
		DirY:      float32(dirY * invLen),
		DirZ:      float32(dirZ * invLen),
		Intensity: float32(intensity),
		Warmth:    float32(warmth),
		Twilight:  float32(twilight),
	}
}
