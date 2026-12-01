CREATE DATABASE IF NOT EXISTS homepro;
USE homepro;

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(150) NOT NULL UNIQUE,
  phone VARCHAR(20),
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('customer','worker','admin') NOT NULL DEFAULT 'customer',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS services (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  description VARCHAR(255),
  price DECIMAL(10,2) NOT NULL DEFAULT 299,
  active BOOLEAN DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS worker_profiles (
  user_id INT PRIMARY KEY,
  service_type VARCHAR(100) DEFAULT 'Home Cleaning',
  is_online BOOLEAN DEFAULT FALSE,
  latitude DECIMAL(10,7) NULL,
  longitude DECIMAL(10,7) NULL,
  last_location_at TIMESTAMP NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS bookings (
  id INT AUTO_INCREMENT PRIMARY KEY,
  customer_id INT NOT NULL,
  worker_id INT NULL,
  service_id INT NOT NULL,
  address VARCHAR(255) NOT NULL,
  scheduled_at DATETIME NOT NULL,
  notes VARCHAR(500),
  status ENUM('open','accepted','in_progress','completed','cancelled') DEFAULT 'open',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (customer_id) REFERENCES users(id),
  FOREIGN KEY (worker_id) REFERENCES users(id),
  FOREIGN KEY (service_id) REFERENCES services(id)
);

CREATE TABLE IF NOT EXISTS job_acceptance (
  booking_id INT PRIMARY KEY,
  worker_id INT NOT NULL,
  accepted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (booking_id) REFERENCES bookings(id),
  FOREIGN KEY (worker_id) REFERENCES users(id)
);

INSERT INTO services (name, description, price) VALUES
('Home Cleaning','Professional home cleaning service',499),
('Bathroom Cleaning','Deep bathroom cleaning',299),
('Electrician','Electrical repair and installation',349),
('Plumbing','Tap, pipe and plumbing support',349),
('AC Service','AC inspection and service',599),
('Kitchen Cleaning','Kitchen deep cleaning',399)
ON DUPLICATE KEY UPDATE name=VALUES(name);
